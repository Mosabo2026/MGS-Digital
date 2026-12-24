from fastapi.testclient import TestClient
from app import main, core
from test_core import row
import fitz

def test_workflow(tmp_path,monkeypatch):
    monkeypatch.setattr(main,'DATA',tmp_path); monkeypatch.setattr(main,'CONFIG',{'clients':[{'id':'demo','name':'Demo','rules':[],'notes':[]}],'general':[],'notes':[]})
    c=TestClient(main.app); url='/api/demo/2026-09'
    assert c.get('/').status_code==200
    doc=fitz.open();p=doc.new_page();p.insert_text((60,60),'Beleg 14.09.2026, Betrag 40,00 EUR. Test Rechnung.'); data=doc.tobytes();doc.close()
    u=c.post(url+'/upload',files={'file':('test.pdf',data,'application/pdf')}); assert u.status_code==200; w=u.json();assert '40,00' in w['documents'][0]['pages'][0]['text']
    f=row(); payload={**f,'id':None,'revision':w['revision']}; r=c.post(url+'/row',json=payload);assert r.status_code==200,r.text;w=r.json();rid=w['rows'][0]['id']
    assert c.post(url+'/export',json={'revision':w['revision'],'mms_confirmed':True}).status_code==400
    f['fields'][2]='1234';assert c.post(url+'/row',json={**f,'id':rid,'revision':w['revision']}).status_code==400
    w=c.post(url+'/balances',json={'revision':w['revision'],'balances':{'1000':{'start':'100,00','end':'60,00'}}}).json()
    result=c.post(url+'/export',json={'revision':w['revision'],'mms_confirmed':True});assert result.status_code==200,result.text;assert core.parse_transfer(result.content)[1][0][2]=='904250'

def test_import(tmp_path,monkeypatch):
    monkeypatch.setattr(main,'DATA',tmp_path);monkeypatch.setattr(main,'CONFIG',{'clients':[{'id':'demo','name':'Demo','rules':[],'notes':[]}],'general':[],'notes':[]})
    c=TestClient(main.app);raw=core.export_transfer([row()],'Demo','2026-09');u=c.post('/api/demo/2026-09/import',files={'file':('TRANSFER.CSV',raw,'text/csv')});assert u.status_code==200,u.text;assert u.json()['rows'][0]['fields']==row()['fields'];assert not u.json()['rows'][0]['confirmed']

def test_approve_unchanged_import(tmp_path,monkeypatch):
    monkeypatch.setattr(main,'DATA',tmp_path);monkeypatch.setattr(main,'CONFIG',{'clients':[{'id':'demo','name':'Demo','rules':[],'notes':[]}],'general':[],'notes':[]})
    c=TestClient(main.app);url='/api/demo/2026-09';raw=core.export_transfer([row()],'Demo','2026-09')
    w=c.post(url+'/import',files={'file':('TRANSFER.CSV',raw,'text/csv')}).json()
    r=c.post(url+'/approve-import',json={'revision':w['revision'],'reviewed':True});assert r.status_code==200,r.text;assert r.json()['rows'][0]['confirmed']
