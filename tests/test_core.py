import csv, io, json
from pathlib import Path
from app import core

def row(num='1', amount='-40,00', acct='1000', other='904250', day='14.09.2026', text='DK Schanktechnik Reinigung Quittung 941-26'):
    f=core.blank_row(); f[0]=num; f[1]=amount; f[2]=other; f[4]='999'; f[5]=day; f[6]=acct; f[9]='4'; f[10]=text
    return {'id':num,'fields':f,'source':'Test, Seite 1','confirmed':True}

def test_transfer_roundtrip():
    r=row(text='Umsatz Erlöse 7%'); raw=core.export_transfer([r],'Demo','2026-09'); h,rows,w=core.parse_transfer(raw)
    assert rows==[r['fields']] and not w and len(h)==14 and len(rows[0])==15
    assert b'Erl\xf6se' in raw and raw.count(b'\r\n')==15

def test_count_discrepancy():
    raw=core.export_transfer([row()],'Demo','2026-09').replace(b'Anzahl Buchungen: 1',b'Anzahl Buchungen: 167')
    assert core.parse_transfer(raw)[2]==['Dateikopf: 167 Buchungen; tatsächlich 1.']

def test_balance_and_validation():
    r=row(); assert not core.validate([r],'2026-09'); assert core.balance([r],'1000','100,00','60,00')['ok']
    assert core.balance([r],'1000','100,00','50,00')['difference']=='10,00'
    assert core.validate([r,r],'2026-09'); assert core.validate([r],'2026-10')
    r['confirmed']=False; assert core.validate([r],'2026-09')

def test_different_amounts_not_duplicate():
    a=row('1','-190,40','1200',day='09.09.2026');b=row('2')
    assert core.duplicate_pairs([a,b])==[]
    c=row('3','-40,00','1200'); assert core.duplicate_pairs([b,c])

def test_business_day():
    assert core.business_date('03.10.2026',True)=='02.10.2026'
    assert core.business_date('01.11.2026',True)=='31.10.2026'

def test_client_precedence():
    general={'label':'Wolt','account':'1367'}; specific={'label':'Wolt','account':'1366'}
    assert core.suggest({'general':[general]},{'rules':[specific]},'Wolt','Bank','1,00')['account']=='1366'
    assert core.suggest({'general':[general]},{'rules':[]},'Unbekannt','Bank','1,00') is None

def test_context_and_amount():
    r={'label':'Gebr. Westhoff','account':'79906','amount':'210.00','scope':'Bank'}
    c={'rules':[r]}; g={'general':[]}
    assert core.suggest(g,c,'Gebr. Westhoff','Bank','-210,00')['account']=='79906'
    assert core.suggest(g,c,'Gebr. Westhoff','Kasse','-210,00') is None
    assert core.suggest(g,c,'Gebr. Westhoff','Bank','-211,00') is None

def test_preserve_combined_account_and_comment():
    r=row(other='4003400',text='Atlas Food; Quittung'); raw=core.export_transfer([r],'Demo','2026-09')
    assert core.parse_transfer(raw)[1][0]==r['fields']

def test_bank_sort_only():
    a=row('1',acct='1200',day='20.09.2026'); b=row('2',day='14.09.2026');c=row('3',acct='1200',day='10.09.2026')
    assert [r[0] for r in core.parse_transfer(core.export_transfer([a,b,c],'Demo','2026-09',True))[1]]==['3','2','1']
