"""MGS accounting helpers. No guessed account numbers or automatic deletion."""
import csv, io, json, re, unicodedata
from datetime import datetime, date, timedelta
from decimal import Decimal, InvalidOperation
from pathlib import Path
from difflib import SequenceMatcher

ROOT = Path(__file__).resolve().parents[1]
HEADER = json.loads((ROOT/'config/mms_header.json').read_text(encoding='utf-8'))
FIELDS = HEADER[-1]

def money(value):
    s = str(value).strip().replace('€','').replace(' ','').replace('\u00a0','')
    if ',' in s: s = s.replace('.','').replace(',','.')
    try:
        d = Decimal(s)
        if not d.is_finite() or d != d.quantize(Decimal('.01')): raise ValueError()
        return d.quantize(Decimal('.01'))
    except (InvalidOperation, ValueError): raise ValueError(f'Ungültiger Betrag: {value}')

def german(d): return f'{money(d):.2f}'.replace('.',',')
def normalize(s): return ' '.join(unicodedata.normalize('NFKC',str(s)).casefold().split())
def booking_date(s): return datetime.strptime(s,'%d.%m.%Y').date()
def business_date(s, after_midnight=False): return (booking_date(s)-timedelta(days=int(after_midnight))).strftime('%d.%m.%Y')

def blank_row(): return ['','','','0','','','','0','0','','','','','','']

def available_rules(config, client, scope, amount=None):
    result=[]
    for origin, rules in [('Mandant',client['rules']),('MGS',config['general'])]:
        for rule in rules:
            if rule.get('scope') and rule['scope']!=scope: continue
            if rule.get('amount') and (amount is None or abs(money(amount))!=money(rule['amount'])): continue
            result.append({**rule,'origin':origin})
    return result

def suggest(config, client, label, scope, amount):
    # Only explicit label/alias match. Conflicting or context-specific matches stay open.
    key=normalize(label)
    rules=available_rules(config,client,scope,amount)
    for origin in ['Mandant','MGS']:
        matches=[r for r in rules if r['origin']==origin and key in {normalize(r['label']),*(normalize(x) for x in r['label'].split(' / '))}]
        if matches:
            return matches[0] if len({r['account'] for r in matches})==1 else None
    return None

def parse_transfer(raw):
    try: content=raw.decode('cp1252')
    except UnicodeDecodeError as e: raise ValueError('Keine gültige Windows-1252-Datei.') from e
    rows=list(csv.reader(io.StringIO(content,newline=''),delimiter=';'))
    if len(rows)<14 or any(len(row)!=15 for row in rows) or rows[13]!=FIELDS or 'Format Version 1.4' not in rows[12][0]:
        raise ValueError('Keine unterstützte MMS-1.4-TRANSFER-Vorlage mit 15 Spalten.')
    if not all(row[0].isdigit() for row in rows[14:]): raise ValueError('Ungültige Buchungsnummer.')
    warnings=[]
    count=re.search(r'Anzahl Buchungen:\s*(\d+)',rows[3][0])
    if not count or int(count[1])!=len(rows)-14: warnings.append(f'Dateikopf: {count[1] if count else "unbekannt"} Buchungen; tatsächlich {len(rows)-14}.')
    if '\n' in content.replace('\r\n',''): warnings.append('Zeilenenden entsprechen nicht durchgehend CRLF.')
    return rows[:14],rows[14:],warnings

def validate(rows,period):
    errors=[]; seen=set()
    for i,rec in enumerate(rows,1):
        f=rec['fields']; prefix=f'Zeile {i}: '
        if len(f)!=15: errors.append(prefix+'15 Spalten erforderlich.');continue
        try:
            if not f[0].isdigit() or int(f[0])<1: raise ValueError('Buchungsnummer fehlt/ungültig.')
            if f[0] in seen: raise ValueError('Buchungsnummer doppelt.')
            seen.add(f[0]); money(f[1]); day=booking_date(f[5])
            if day.strftime('%d.%m.%Y')!=f[5] or day.strftime('%Y-%m')!=period: raise ValueError('Datum außerhalb des Zeitraums oder nicht TT.MM.JJJJ.')
            if not all(re.fullmatch(r'\d+',f[j]) and int(f[j])>0 for j in (2,6)): raise ValueError('Konto/Gegenkonto fehlt oder ist ungültig.')
            if f[2]==f[6]: raise ValueError('Konto und Gegenkonto identisch.')
            if not f[10].strip(): raise ValueError('Kommentar fehlt.')
            if not f[9].strip(): raise ValueError('Abr fehlt; aus bestätigter Vorlage übernehmen.')
            if any('\n' in v or '\r' in v or '\x00' in v for v in f): raise ValueError('Unzulässiger Zeilenumbruch/Steuerzeichen.')
            ';'.join(f).encode('cp1252')
            if not rec.get('confirmed'): raise ValueError('Noch nicht freigegeben.')
            if not rec.get('source','').strip(): raise ValueError('Belegquelle fehlt.')
        except (ValueError,UnicodeError) as e: errors.append(prefix+str(e))
    return errors

def duplicate_pairs(rows):
    parsed=[]; pairs=[]
    for rec in rows:
        f=rec['fields']
        try: parsed.append((rec,money(f[1]),booking_date(f[5])))
        except (ValueError,IndexError): continue
    for i,(a,amount,day) in enumerate(parsed):
        for b,other,day2 in parsed[i+1:]:
            x,y=a['fields'],b['fields']
            if amount!=other or abs((day-day2).days)>3: continue
            similarity=SequenceMatcher(None,normalize(x[10]),normalize(y[10])).ratio()
            if similarity>=.65 or (x[4] and x[4]==y[4] and x[6]!=y[6] and {x[6],y[6]}=={'1000','1200'}):
                pairs.append(f'Nr. {x[0]} / {y[0]}: gleicher Betrag, ähnlicher Text oder Beleg – manuell abgleichen.')
                if len(pairs)>=100: return pairs+['Weitere Treffer möglich.']
    return pairs

def balance(rows,account,start,end):
    try:
        total=sum((money(r['fields'][1]) for r in rows if r['fields'][6]==account),Decimal(0))
        result={'movement':german(total),'actual':None,'difference':None,'ok':False}
        if start is not None and end is not None and str(start).strip() and str(end).strip():
            actual=money(start)+total; diff=actual-money(end)
            result.update(actual=german(actual),difference=german(diff),ok=diff==0)
        return result
    except ValueError: return {'movement':None,'actual':None,'difference':None,'ok':False}

def export_transfer(rows,client,period,sort_bank=False,original_header=None):
    records=list(rows)
    if sort_bank:
        ordered=iter(sorted((r for r in records if r['fields'][6]=='1200'),key=lambda r:booking_date(r['fields'][5])))
        records=[next(ordered) if r['fields'][6]=='1200' else r for r in records]
    h=[row[:] for row in (original_header or HEADER)]
    values=dict(count=len(records),client=client,year=period[:4],accounts=len({r['fields'][j] for r in records for j in (2,6)}),timestamp=datetime.now().strftime('%d.%m.%Y, %H:%M:%S'))
    for i in (3,4,5,6,8):
        if original_header:
            if i in (3,8): h[i][0]=HEADER[i][0].format(**values)
        else: h[i][0]=h[i][0].format(**values)
    stream=io.StringIO(newline=''); writer=csv.writer(stream,delimiter=';',lineterminator='\r\n')
    writer.writerows(h)
    writer.writerows(r['fields'] for r in records)
    raw=stream.getvalue().encode('cp1252'); _,check,warnings=parse_transfer(raw)
    if warnings or check!=[r['fields'] for r in records]: raise ValueError('CSV-Rückprüfung fehlgeschlagen.')
    return raw
