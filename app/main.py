import json, os, re, secrets, threading, uuid
from datetime import datetime
from pathlib import Path
from base64 import b64decode
from fastapi import FastAPI, UploadFile, File, HTTPException, Request
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from . import core, reader

ROOT=core.ROOT; DATA=Path(os.getenv('MGS_DATA',str(ROOT/'data'))); DATA.mkdir(parents=True,exist_ok=True)
RULES=Path(os.getenv('MGS_RULES',str(ROOT/'private/rules.json')))
CONFIG=json.loads((RULES if RULES.exists() else ROOT/'config/rules.example.json').read_text(encoding='utf-8'))
LOCK=threading.RLock(); app=FastAPI(title='MGS-Digital',version='0.1.0',docs_url=None,redoc_url=None,openapi_url=None)
app.mount('/static',StaticFiles(directory=ROOT/'app/static'),name='static')
USER=os.getenv('MGS_USER',''); PASSWORD=os.getenv('MGS_PASSWORD','')
if bool(USER)!=bool(PASSWORD): raise RuntimeError('MGS_USER und MGS_PASSWORD zusammen setzen.')

@app.middleware('http')
async def access(request:Request,call_next):
    if USER:
        try:
            auth=request.headers.get('authorization',''); value=b64decode(auth[6:],validate=True).decode('utf-8') if auth.startswith('Basic ') else ''
            u,p=value.split(':',1); ok=secrets.compare_digest(u.encode(),USER.encode()) and secrets.compare_digest(p.encode(),PASSWORD.encode())
        except Exception: ok=False
        if not ok: return Response(status_code=401,headers={'WWW-Authenticate':'Basic realm="MGS-Digital", charset="UTF-8"'})
    if request.method not in ('GET','HEAD','OPTIONS'):
        origin=request.headers.get('origin')
        if origin and origin.split('://',1)[-1]!=request.headers.get('host'): return Response(status_code=403)
    response=await call_next(request); response.headers['Cache-Control']='no-store'; response.headers['X-Content-Type-Options']='nosniff'; response.headers['X-Frame-Options']='DENY'; return response

def client_for(cid):
    for c in CONFIG['clients']:
        if c['id']==cid:return c
    raise HTTPException(404,'Mandant unbekannt.')
def location(cid,period):
    client_for(cid)
    if not re.fullmatch(r'\d{4}-(0[1-9]|1[0-2])',period): raise HTTPException(400,'Ungültiger Zeitraum.')
    p=DATA/cid/period;p.mkdir(parents=True,exist_ok=True);return p

def load(p):
    f=p/'workspace.json'
    return json.loads(f.read_text(encoding='utf-8')) if f.exists() else {'rows':[],'documents':[],'warnings':[],'changes':[],'balances':{},'revision':0}
def save(p,w):
    w['revision']+=1; t=p/'workspace.tmp';t.write_text(json.dumps(w,ensure_ascii=False,indent=2),encoding='utf-8');t.replace(p/'workspace.json')
def fail(e):raise HTTPException(400,str(e))
def rec(fields,source='',confirmed=False):return {'id':uuid.uuid4().hex,'fields':fields,'source':source,'confirmed':confirmed}

@app.get('/')
def index():return FileResponse(ROOT/'app/static/index.html')
@app.get('/api/config')
def config():return CONFIG
@app.get('/api/{cid}/{period}')
def workspace(cid:str,period:str):
    with LOCK:return load(location(cid,period))

class RowEdit(BaseModel):
    id:str|None=None
    fields:list[str]
    source:str=''
    confirmed:bool=False
    revision:int

@app.post('/api/{cid}/{period}/row')
def update_row(cid:str,period:str,body:RowEdit):
    if len(body.fields)!=15:fail('15 Spalten erforderlich.')
    with LOCK:
        p=location(cid,period);w=load(p)
        if body.revision!=w['revision']:raise HTTPException(409,'Arbeitsstand geändert. Neu laden.')
        old=next((x for x in w['rows'] if x['id']==body.id),None)
        if body.id and not old:raise HTTPException(404,'Buchung nicht gefunden.')
        if old and old['confirmed'] and (old['fields']!=body.fields or old['source']!=body.source):fail('Bestätigte Buchung zuerst ausdrücklich zurücksetzen.')
        if body.confirmed:
            errors=core.validate([{'fields':body.fields,'source':body.source,'confirmed':True}],period)
            if errors:fail('; '.join(errors))
        new=rec(body.fields,body.source,body.confirmed)
        if old:
            new['id']=old['id'];w['rows'][w['rows'].index(old)]=new
            if old['fields']!=new['fields'] or old['confirmed']!=new['confirmed'] or old['source']!=new['source']:
                w['changes'].append({'time':datetime.now().isoformat(timespec='seconds'),'action':'Korrektur/Freigabe','before':old,'after':new})
        else:
            w['rows'].append(new);w['changes'].append({'time':datetime.now().isoformat(timespec='seconds'),'action':'Neue Buchung/Kontierung','after':new})
        save(p,w);return w

@app.delete('/api/{cid}/{period}/row/{rid}')
def delete_row(cid:str,period:str,rid:str,revision:int):
    with LOCK:
        p=location(cid,period);w=load(p)
        if revision!=w['revision']:raise HTTPException(409,'Arbeitsstand geändert. Neu laden.')
        old=next((r for r in w['rows'] if r['id']==rid),None)
        if not old:raise HTTPException(404,'Nicht gefunden.')
        if old['confirmed']:fail('Freigabe zuerst zurücksetzen.')
        w['rows'].remove(old);w['changes'].append({'time':datetime.now().isoformat(timespec='seconds'),'action':'Entfernt','before':old});save(p,w);return w

@app.post('/api/{cid}/{period}/upload')
def upload(cid:str,period:str,file:UploadFile=File(...)):
    p=location(cid,period);raw=file.file.read(30*1024*1024+1)
    if len(raw)>30*1024*1024:fail('Datei größer als 30 MB.')
    name=Path(file.filename or 'Beleg').name
    try:pages=reader.read_pages(raw,name)
    except Exception as e:fail(f'Datei konnte nicht gelesen werden: {e}')
    with LOCK:
        w=load(p);did=uuid.uuid4().hex; filename=did+Path(name).suffix.lower();(p/filename).write_bytes(raw)
        w['documents'].append({'id':did,'name':name,'file':filename,'pages':pages});save(p,w);return w

@app.get('/api/{cid}/{period}/document/{did}')
def document(cid:str,period:str,did:str):
    p=location(cid,period)
    with LOCK:d=next((x for x in load(p)['documents'] if x['id']==did),None)
    if not d:raise HTTPException(404,'Beleg nicht gefunden.')
    return FileResponse(p/d['file'],filename=d['name'],content_disposition_type='inline')

@app.post('/api/{cid}/{period}/import')
def import_csv(cid:str,period:str,file:UploadFile=File(...)):
    raw=file.file.read(5*1024*1024+1)
    if len(raw)>5*1024*1024:fail('CSV größer als 5 MB.')
    try:header,rows,warnings=core.parse_transfer(raw)
    except ValueError as e:fail(e)
    name=client_for(cid)['name']; declared=header[4][0].split(':',2)[-1].strip()
    if not any(core.normalize(part.strip()) in core.normalize(declared) for part in name.split('/') if part.strip()):fail(f'Mandant der CSV ({declared}) stimmt nicht mit {name} überein.')
    if any(not re.fullmatch(r'\d{2}\.\d{2}\.\d{4}',r[5]) or r[5][6:]+'-'+r[5][3:5]!=period for r in rows):fail('CSV enthält Buchungen außerhalb des gewählten Monats.')
    with LOCK:
        p=location(cid,period);w=load(p)
        if w['rows']:fail('Import nur in leeren Arbeitsstand, damit vorhandene Buchungen nicht überschrieben werden.')
        w['rows']=[rec(r,f'{file.filename}, CSV-Zeile {i+15}') for i,r in enumerate(rows)];w['warnings']+=warnings;w['original_header']=header
        (p/'original-transfer.csv').write_bytes(raw);save(p,w);return w

class Settings(BaseModel):
    revision:int
    balances:dict[str,dict[str,str]]
@app.post('/api/{cid}/{period}/balances')
def set_balances(cid:str,period:str,body:Settings):
    with LOCK:
        p=location(cid,period);w=load(p)
        if w['revision']!=body.revision:raise HTTPException(409,'Arbeitsstand geändert. Neu laden.')
        try:
            for v in body.balances.values():
                for key in ('start','end'):
                    if v.get(key,'').strip():core.money(v[key])
        except ValueError as e:fail(e)
        w['balances']=body.balances;save(p,w);return w

def report(w,period):
    errors=core.validate(w['rows'],period); warnings=w['warnings']+core.duplicate_pairs(w['rows']);balances={}
    for account in ('1000','1200'):
        if any(r['fields'][6]==account for r in w['rows']):
            v=w['balances'].get(account,{});b=core.balance(w['rows'],account,v.get('start'),v.get('end'));balances[account]=b
            if b['difference'] is not None and not b['ok']:errors.append(f'Konto {account}: Bestandsdifferenz {b["difference"]} EUR.')
            elif not b['ok']:warnings.append(f'Konto {account}: Bestandsabgleich fehlt.')
    for r in w['rows']:
        if r['fields'][2]=='1792':warnings.append(f'Nr. {r["fields"][0]}: vorläufig 1792, Klärung erforderlich.')
    return {'errors':errors,'warnings':warnings,'balances':balances}
@app.get('/api/{cid}/{period}/report')
def check(cid:str,period:str):
    with LOCK:return report(load(location(cid,period)),period)

class Export(BaseModel):
    revision:int
    acknowledged:bool=False
    mms_confirmed:bool=False
@app.post('/api/{cid}/{period}/export')
def export(cid:str,period:str,body:Export):
    with LOCK:
        p=location(cid,period);w=load(p);c=client_for(cid)
        if w['revision']!=body.revision:raise HTTPException(409,'Arbeitsstand geändert. Neu laden.')
        if not w['rows']:fail('Keine Buchungen.')
        if cid in ('ay-balam','rebira'):fail('EXTF-Originalvorlage fehlt. Kein MMS-Ersatzexport.')
        if not body.mms_confirmed:fail('MMS-Vorlage ausdrücklich für diesen Mandanten bestätigen.')
        r=report(w,period)
        if r['errors']:fail('Export gesperrt: '+'; '.join(r['errors'][:8]))
        if r['warnings'] and not body.acknowledged:fail('Warnungen prüfen und ausdrücklich bestätigen.')
        try:raw=core.export_transfer(w['rows'],c['name'],period,sort_bank=cid=='sam',original_header=w.get('original_header'))
        except ValueError as e:fail(e)
        w['changes'].append({'time':datetime.now().isoformat(timespec='seconds'),'action':'MMS-Export','count':len(w['rows']),'warnings':r['warnings']});save(p,w)
        return Response(raw,media_type='text/csv; charset=windows-1252',headers={'Content-Disposition':'attachment; filename="TRANSFER.CSV"'})

class Suggestion(BaseModel):
    label:str
    account:str
    amount:str
@app.post('/api/{cid}/{period}/suggest')
def suggest(cid:str,period:str,body:Suggestion):
    location(cid,period);scope={'1000':'Kasse','1200':'Bank'}.get(body.account,'')
    try:
        core.money(body.amount)
        rule=core.suggest(CONFIG,client_for(cid),body.label,scope,body.amount)
    except ValueError as e:fail(e)
    return {'rule':rule}

class ApproveImport(BaseModel):
    revision:int
    reviewed:bool=False
@app.post('/api/{cid}/{period}/approve-import')
def approve_import(cid:str,period:str,body:ApproveImport):
    if not body.reviewed:fail('Manuelle Prüfung bestätigen.')
    with LOCK:
        p=location(cid,period);w=load(p)
        if w['revision']!=body.revision:raise HTTPException(409,'Arbeitsstand geändert. Neu laden.')
        if not (p/'original-transfer.csv').exists():fail('Kein Originalimport vorhanden.')
        _,original,_=core.parse_transfer((p/'original-transfer.csv').read_bytes())
        candidates=[r for r in w['rows'] if not r['confirmed'] and r['fields'] in original and re.search(r', CSV-Zeile \d+$',r['source'])]
        if not candidates:fail('Keine unveränderten importierten Buchungen zur Freigabe.')
        check=[{**r,'confirmed':True} for r in candidates];errors=core.validate(check,period)
        if errors:fail('; '.join(errors[:8]))
        for r in candidates:r['confirmed']=True
        w['changes'].append({'time':datetime.now().isoformat(timespec='seconds'),'action':'Unveränderte Importbuchungen gesammelt freigegeben','ids':[r['id'] for r in candidates]});save(p,w);return w
