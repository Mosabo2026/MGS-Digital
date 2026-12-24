'use strict';

const $ = id => document.getElementById(id);
const mgsAsset = file => new URL('./assets/' + file, document.baseURI).href;
let mgsPdfLib = null, mgsOCRScriptPromise = null, mgsOCRWorkers = [];
let mgsCustomer = {company:'',transferRules:[]};
const mgsCheckScanAbort = () => {};
const mgsScanStatus = message => { $('uploadStatus').textContent = message; };
const normalize = mgsNormalizeAccountText;
const makesId = () => globalThis.crypto?.randomUUID?.() ?? Date.now()+'-'+Math.random().toString(36).slice(2);
const moneyPattern = '[−-]?\\s*(?:\\d{1,3}(?:[. ]\\d{3})+|\\d+)[,.]\\d{2}';
const referencePattern = /\b(?:Rechnung(?:s?[- ]?(?:nummer|nr\.?))|Invoice\s*(?:No\.?|Number)|RE[- ]?Nr\.?)\s*[:#]?\s*([A-Z0-9][A-Z0-9._/-]{2,45})/i;

function mgsDateSerial(value) {
  const match = /^(20\d\d)-(\d\d)-(\d\d)$/.exec(value || '');
  return match && mgsValidDate(...match.slice(1)) === value ? 1 : null;
}

function readCents(value) {
  const raw = String(value ?? '').replace(/[€−]/g,char=>char==='€'?'':'-').trim();
  if (!/^[+-]?(?:\d{1,3}(?:[. ]\d{3})+|\d+)(?:,\d{1,2})?$/.test(raw)) return null;
  const [whole,fraction=''] = raw.replace(/[. ]/g,'').split(',');
  const cents = (Math.abs(Number(whole))*100 + Number(fraction.padEnd(2,'0'))) * (whole.startsWith('-')?-1:1);
  return Number.isSafeInteger(cents) ? cents : null;
}

function signedCents(row) {
  const cents=mgsTransferCents(row.amount);
  return cents===null?null:cents*(row.direction==='out'?-1:1);
}

function statementDate(line,period) {
  const match=/^(\d{1,2})[./](\d{1,2})\.(?:(20\d{2}|\d{2})(?=\s))?(?=\s|$)\s*/.exec(line);
  if (!match) return null;
  const year=match[3]?.length===2?'20'+match[3]:match[3]||period.slice(0,4);
  return {date:mgsValidDate(year,match[2],match[1]),end:match[0].length};
}

function signedStatementAmount(line) {
  const match=new RegExp('([+−-]?)\\s*('+moneyPattern+')\\s*(?:EUR|€)?\\s*([SH+−-])?\\s*$','i').exec(line);
  if (!match || (match.index>0&&/[\d/.,]/.test(line[match.index-1]))) return null;
  const prefix=match[1]||match[2].trim()[0],suffix=match[3]?.toUpperCase();
  const sign=['S','-','−'].includes(suffix)||['-','−'].includes(prefix)?-1:
    suffix==='H'||suffix==='+'||prefix==='+'?1:0;
  const raw=match[2].replace(/^[\s−-]+/,'');
  const amount=readCents(raw.includes(',')?raw:raw.replace(/\.(\d{2})$/,',$1'));
  return amount===null?null:{cents:sign ? sign*amount : null, unsigned:amount,index:match.index};
}

function statementBalance(line) {
  const amount=signedStatementAmount(line);
  return amount?.cents ?? amount?.unsigned ?? null;
}

function statementPages(pages) {
  const isStatement=text=>/(?:^|\n)\s*(?:Kontoauszug\b|(?:Alter|Neuer)\s+(?:Kontostand|Saldo)\b|Buchungstag\s+Valuta\b)/i.test(text);
  const isInvoice=text=>/(?:^|\n)[\s|]*(?:Rechnung(?:\s+Beleg[- ]?Nr)?\b|(?:Mehrbedarfsabrechnung|Servicerechnung)\b|(?:Rechnungs|Gesamt|End)betrag\b|Kassenzettel\b|Kassenbon\b)/i.test(text)||
    /\bRechnungsbetrag\b/i.test(text)&&/\b(?:MwSt|Rechnungsdatum|USt[- .]?Id)\b/i.test(text);
  const hasStatement=pages.some(page=>isStatement(page.text)||isStatement(page.checkText||''));
  return hasStatement?pages.filter(page=>isStatement(page.text)||!isInvoice(page.text)):[];
}

function bankEvidenceRows(pages,company,rules) {
  return pages.map(page=>{
    const text=page.text;
    const receipt=mgsParseReceipt(text);
    const grossValues=new Set();
    for(const line of text.split(/\r?\n/)){
      const label=line.match(/\b(?:Rechnungsbetrag|Endbetrag|Gesamtbetrag|Summe\s*:)\s*(?:brutto\b)?\s*(?:in\s+)?(?:EUR|€)?[\s:=_]*((?:\d{1,3}(?:[. ]\d{3})+|\d+),\d{2})\b/i);
      if(label) grossValues.add(readCents(label[1]));
    }
    const amount=grossValues.size===1?[...grossValues][0]/100:grossValues.size===0?receipt.amount:undefined;
    const markings=(page.embedded||'').trim();
    const terms=markings.split(/\r?\n/).map(line=>line.trim()).filter(Boolean);
    const isolated=[...new Set(terms.filter(line=>/^\d{4,8}$/.test(line)&&!['1000','1200'].includes(line)))];
    const parts=mgsAccountAllocations(terms);
    const direction=/\b(?:Storno|Gutschrift)\b/i.test(text)&&!/\bRechnungsbetrag\b/i.test(text)?'in':'out';
    const invoiceLine=text.match(/(?:^|\n)\s*.*\bLieferschein\b[^\n]*?\bvom\s+\d{1,2}\s*\.\s*\d{1,2}\s*\.\s*20\d{2}\s+(\d{5,12})\s+\d{3,8}\s+(\d{1,2}\.\d{1,2}\.20\d{2})\b/i);
    const number=invoiceLine?.[1]||receipt.invoiceNumber||text.match(/(?:^|\n)[\s|]*(\d{5,12})\s+Seite\s+\d+\b/i)?.[1]||'';
    const documentDate=invoiceLine?mgsReceiptDate([invoiceLine[2]]):receipt.date;
    const ggkto=isolated.length===1&&!parts.length?isolated[0]:
      (!markings&&amount?mgsTransferAccount(receipt.name,company,'Bank',direction,rules):'');
    return {payment:'Bank',kind:'evidence',page:page.number,source:'Seite '+page.number+' · Bankbeleg',
      documentDate:documentDate||'',date:'',direction,amount:amount??'',number,
      reference:number,partner:receipt.name||'',comment:receipt.name||'Bankbeleg',ggkto,
      markings,verifiedAccount:isolated.length===1&&!parts.length?isolated[0]:'',reviewReason:''};
  });
}

function attachBankEvidence(records) {
  const evidence=records.filter(row=>row.kind==='evidence'&&row.number&&signedCents(row)&&row.partner);
  const actual=records.filter(row=>row.kind!=='evidence'&&row.payment==='Bank'&&!row.ignored&&row.date&&signedCents(row));
  const matches=new Map();
  for(const doc of evidence){
    const key=normalize(doc.number);
    const statements=actual.filter(row=>signedCents(row)===signedCents(doc)&&samePartner(doc,row)&&
      (key===normalize(row.reference||row.number)||(' '+normalize(row.comment)+' ').includes(' '+key+' ')));
    if(statements.length!==1) continue;
    const row=statements[0];
    if(!matches.has(row.id)) matches.set(row.id,[]);
    matches.get(row.id).push(doc);
  }
  for(const row of actual){
    const docs=matches.get(row.id);
    if(docs?.length!==1) continue;
    const [doc]=docs;
    doc.bankBookingDate=row.date;
    if(!row.number) row.number=doc.number;
    if(!row.confirmed&&!row.accountEdited&&(!row.ggkto||row.ggkto==='1792')&&doc.verifiedAccount)
      row.ggkto=doc.verifiedAccount;
  }
}

function parseStatement(pages,period,company) {
  let pending=null, opening=null, closing=null;
  const rows=[];
  const balanceIssues=[];
  const finish=()=>{
    if (!pending) return;
    let details=pending.details;
    if (/\bMETAXA\b/.test(normalize(company)) && details.length>1 &&
        /^(?:(?:SEPA[ -])?(?:Überweisung|Ueberweisung|Gutschrift|Lastschrift)(?:\s+(?:online|SEPA))?)$/i.test(details[0])) {
      details=details.slice(1);
    }
    const comment=details.join(' ').trim(), cents=pending.amount?.cents;
    const direction=cents<0?'out':cents>0?'in':'';
    const reason=[
      !pending.date?'Buchungsdatum prüfen.':'',
      !cents?'Betrag und Soll/Haben am Auszug prüfen.':'',
      pending.ocr?'Scan am Original prüfen.':'',
      !comment?'Vollständigen Buchungstext am Auszug prüfen.':''
    ].filter(Boolean).join(' ');
    rows.push({date:pending.date,amount:(pending.amount?.unsigned||0)/100||'',direction,payment:'Bank',
      comment,number:comment.match(referencePattern)?.[1]||'',reference:comment.match(referencePattern)?.[1]||'',
      page:pending.page,pages:pending.lastPage===pending.page?[pending.page]:[pending.page,pending.lastPage],
      reviewReason:reason,ggkto:''});
    pending=null;
  };
  for (const page of pages) {
    for (const raw of page.text.split(/\r?\n/)) {
      const line=raw.trim().replace(/\s+/g,' ');
      if (!line) continue;
      if (/^(?:Kontostand|Saldo)\b.*\b(?:alt|bisher|Anfang)\b|^(?:Anfangssaldo|Anfangsbestand|Alter (?:Kontostand|Saldo))\b/i.test(line)) {
        const value=statementBalance(line);
        if(opening!==null&&value!==null&&opening!==value) balanceIssues.push('Mehrere unterschiedliche Anfangssalden gefunden.');
        opening??=value;
        continue;
      }
      if (/^(?:Kontostand|Saldo)\b.*\b(?:neu|Ende)\b|^(?:Endsaldo|Endbestand|Neuer (?:Kontostand|Saldo))\b/i.test(line)) {
        const value=statementBalance(line);
        if(closing!==null&&value!==null&&closing!==value) balanceIssues.push('Mehrere unterschiedliche Endsalden gefunden.');
        closing??=value;
        continue;
      }
      if (/^(?:Seite\s+\d|Blatt\s+\d|Kontoauszug\b|Buchungstag\b|Buchung\s+Valuta\b|Übertrag\b|Uebertrag\b|IBAN\s+des\s+Kontos\b)/i.test(line)) continue;
      const beginning=statementDate(line,period);
      if (beginning) {
        finish();
        let body=line.slice(beginning.end);
        const valuta=statementDate(body,period);
        if (valuta) body=body.slice(valuta.end);
        const amount=signedStatementAmount(body);
        const comment=(amount?body.slice(0,amount.index):body).trim();
        pending={date:beginning.date,page:page.number,lastPage:page.number,ocr:page.ocr,amount,details:comment?[comment]:[]};
        continue;
      }
      if (pending) {
        const amount=pending.amount?null:signedStatementAmount(line);
        const comment=(amount?line.slice(0,amount.index):line).trim();
        if (amount) pending.amount=amount;
        if (comment) pending.details.push(comment);
        pending.lastPage=page.number;
        pending.ocr||=page.ocr;
      }
    }
  }
  finish();
  return {rows,opening,closing,balanceIssues};
}

function cashRows(page,file,period,company) {
  const text=page.text;
  const hint=mgsBatchHints(file.name);
  const detected=mgsApplyReceiptEvidence(mgsParseReceipt(text),text,{
    year:hint.year||period.slice(0,4),month:hint.month||period.slice(5,7),name:hint.name,cashReport:page.tall
  });
  const doc={file:file.name, id:String(page.number), batchPage:page.number, batchName:hint.name,
    batchYear:hint.year||period.slice(0,4),batchMonth:hint.month||period.slice(5,7),
    payment:'Kasse',extractedText:text,batchTallSlip:page.tall,
    name:detected.name||'',date:detected.date||'',amount:detected.amount??null,
    invoiceNumber:detected.invoiceNumber,accountHint:detected.accountHint,accountAllocations:detected.accountAllocations,
    kind:detected.kind};
  const isReport=mgsStructuredCashReport(text)||mgsTransferIsReport(doc)||page.tall&&mgsIsFaehrhausCash(doc);
  const isMetaxa=/\bMETAXA\b/.test(normalize(company));
  const reference=text.match(referencePattern)?.[1]||detected.invoiceNumber||'';
  const paidByBank=/\b(?:Zahlungsart|Zahlungsweise|bezahlt)\s*[:=-]?\s*(?:per\s+)?(?:SEPA[- ]?)?(?:Überweisung|Lastschrift)\b/i.test(text);
  let rows;
  if (mgsIsFaehrhausCash(doc)) {
    rows=mgsFaehrhausCashRows(doc);
  } else if (isReport) {
    doc.transferNumber=mgsTransferZBon(text);
    doc.transferDate=isMetaxa?metaxaDay(text,doc.date):doc.date;
    const original=mgsTransferSalesSplit(text,doc.amount);
    rows=original?mgsTransferRowsForDoc({...doc,history:[true]}):
      [mgsTransferNewRow(doc,doc.amount===null,{direction:'in',comment:'Umsatz laut Kassenbericht',reviewReason:'Umsatz, Steueraufteilung und Zahlungswege am Kassenbericht prüfen.'})];
  } else {
    const comment=doc.name
      ?isMetaxa?mgsTransferComment(doc):doc.name
      :'Beleg';
    const explicitCash=detected.payment==='Kasse'||/\b(?:bar(?:verkauf|quittung|auszahlung)|gegen\s+bar|bar\s+erhalten)\b/i.test(text);
    const reason=[
      !detected.date?'Belegdatum fehlt.':'',
      doc.amount===null?'Gesamtbetrag fehlt.':'',
      !doc.name?'Empfänger oder Aussteller prüfen.':'',
      !explicitCash?'Zahlungsart am Original prüfen.':''
    ].filter(Boolean).join(' ');
    rows=mgsTransferRowsForDoc(doc).map(r=>({...r,comment,reviewReason:[r.reviewReason,reason].filter(Boolean).join(' ')}));
    if (doc.accountAllocations?.length&&doc.amount!==null) {
      rows.forEach(r=>{r.splitKey='Beleg';r.splitExpected=mgsTransferCents(doc.amount);});
    }
  }
  return rows.map(r=>({...r,number:r.number||(isMetaxa&&isReport?'':reference),reference,page:page.number,pages:[page.number],
    zGroup:isMetaxa&&isReport?{date:doc.transferDate,number:doc.transferNumber}:null,
    partner:doc.name,bankEvidence:paidByBank,scanEvidence:page.ocr,
    reviewReason:[r.reviewReason,page.ocr?'Scan am Original prüfen.':''].filter(Boolean).join(' ')}));
}

function metaxaDay(text,date) {
  const exact=[...text.matchAll(/\b(\d{1,2})[./](\d{1,2})[./](20\d{2})\s+(\d\d):(\d\d)\b/g)]
    .map(match=>({date:mgsValidDate(match[3],match[2],match[1]),hour:Number(match[4])}));
  const matching=exact.filter(e=>e.date&&(date===''||e.date===date));
  if(matching.length===1) return matching[0].hour<=4?mgsTransferDateAdd(matching[0].date,-1):matching[0].date;
  return date;
}

function metaxaGroups(rows) {
  let anchor=null, precedingPage=0;
  for(const row of rows){
    if(row.page!==precedingPage&&row.zGroup) anchor=row.zGroup;
    precedingPage=row.page;
    if(anchor?.date&&anchor?.number){
      row.date=anchor.date;
      row.number=anchor.number;
    }else{
      row.reviewReason=[row.reviewReason,'Z-Bon und Geschäftstag für diese Beleggruppe am Original prüfen.'].filter(Boolean).join(' ');
    }
  }
  return rows;
}

function readMms(bytes,company='') {
  const charset=new TextDecoder('windows-1252');
  const lines=charset.decode(bytes).split(/\r?\n/);
  const heading=lines.findIndex((line,i)=>line.includes('Buchung Export/Import')&&line.includes('1.4')&&lines[i+1]===mgsTransferHeader);
  if(heading<0)
    throw Error('Bitte eine bestätigte MMS-CSV im Format 1.4 auswählen.');
  const metadata=lines.slice(0,heading).find(line=>/^::\s*Mandant\s*:/i.test(line));
  const declared=metadata?.match(/^::\s*Mandant\s*:\s*([^;(]+)/i)?.[1]?.trim();
  if(company&&declared&&normalize(company)!==normalize(declared))
    throw Error('Die Referenz-CSV gehört zum Mandanten „'+declared+'“.');
  return lines.slice(heading+2).flatMap((line,index)=>{
    if (!line) return [];
    const source=';'+line;
    const tokens=source.match(/;("(?:[^"\r\n]|"")*"|[^;"\r\n]*)(?=;|$)/g);
    const lineNumber=heading+index+3;
    if(tokens?.length!==15||tokens.join('')!==source) throw Error('CSV-Zeile '+lineNumber+' enthält keine 15 gültigen Felder.');
    const fields=tokens.map(token=>{
      const value=token.slice(1);
      return value.startsWith('"')?value.slice(1,-1).replace(/""/g,'"'):value;
    });
    const [nr,raw,ggkto,costCenter,number,dateText,account,skonto,skontoAccount,abr,comment,due,valueDate,vatId,oldParts]=fields;
    const date=statementDate(dateText.replace(/\.(\d{4})$/,'.$1 '),'')?.date;
    const cents=readCents(raw);
    if (!date||!cents||!mgsValidGgkto(ggkto)||!/^\d{1,8}$/.test(account)||!comment.trim()) {
      throw Error('Datum, Betrag oder Kontierung in CSV-Zeile '+lineNumber+' prüfen.');
    }
    const payment=account==='1000'?'Kasse':account==='1200'?'Bank':'';
    return [{nr,date,amount:Math.abs(cents)/100,direction:cents<0?'out':'in',payment,account,
      ggkto,costCenter,number,skonto,skontoAccount,abr,comment,due,valueDate,vatId,oldParts,
      reference:comment.match(referencePattern)?.[1]||''}];
  });
}

function accountRows(rows,company,rules,history) {
  return rows.map(row=>{
    if(row.confirmed||row.kind==='evidence') return row;
    const matched=history.filter(r=>r.payment===row.payment&&r.date===row.date&&r.direction===row.direction&&
      signedCents(r)===signedCents(row)&&(
        normalize(r.comment)===normalize(row.comment)||
        (row.reference&&normalize(row.reference)===normalize(r.reference||r.number)&&samePartner(row,r))
      ));
    const usual=mgsTransferAccount(row.comment,company,row.payment,row.direction,rules);
    const preferred=row.accountEdited&&mgsValidGgkto(row.ggkto)?row.ggkto:
      matched.length===1&&matched[0].ggkto!=='1792'?matched[0].ggkto:usual;
    const existing=matched.length===1?matched[0]:null;
    const get=key=>existing?.[key]??row[key];
    return {...row,ggkto:!row.accountEdited&&(signedCents(row)===null||row.noDefaultAccount&&preferred==='1792')?'':preferred,
      comment:get('comment'),number:get('number'),nr:get('nr'),costCenter:get('costCenter'),skonto:get('skonto'),
      skontoAccount:get('skontoAccount'),abr:get('abr'),due:get('due'),valueDate:get('valueDate'),vatId:get('vatId'),oldParts:get('oldParts')};
  });
}

function samePartner(a,b) {
  const partner=normalize(a.partner);
  const left=normalize(a.comment),right=normalize(b.comment);
  return Boolean((partner.length>=5&&(' '+right+' ').includes(' '+partner+' '))||(left.length>=5&&left===right));
}

function findDuplicate(cash,rows,history) {
  const ref=normalize(cash.reference);
  if(cash.payment!=='Kasse'||cash.direction!=='out'||!ref||!cash.date||!signedCents(cash)||
      rows.filter(r=>r.payment==='Kasse'&&r.direction==='out'&&normalize(r.reference)===ref&&samePartner(cash,r)).length>1) return [];
  const matches=bank=>bank.payment==='Bank'&&bank.direction==='out'&&bank.date&&
    normalize(bank.reference||bank.number)===ref&&signedCents(cash)===signedCents(bank)&&
    Math.abs(mgsTransferDateGap(cash.date,bank.date))<=45&&samePartner(cash,bank);
  const current=rows.filter(matches);
  return current.length?current:history.filter(matches);
}

function totals(rows) {
  return Object.fromEntries(['Kasse','Bank'].map(type=>[type,rows.filter(r=>r.payment===type).reduce((sum,r)=>sum+(signedCents(r)||0),0)]));
}

function splitMismatches(rows) {
  const groups=new Map();
  for(const row of rows.filter(r=>r.splitKey)){
    const group=groups.get(row.splitKey)||{cents:0,expected:row.splitExpected,source:row.source};
    group.cents+=signedCents(row)||0;
    groups.set(row.splitKey,group);
  }
  return [...groups.values()].filter(r=>r.cents!==r.expected);
}

function balanceCheck(opening,closing,amount) {
  return opening===null||closing===null?null:closing-opening-amount;
}

function automaticallyCheckBank(pages,primary,period,company) {
  if(!pages.some(page=>page.ocr)||pages.some(page=>page.ocr&&!page.checkText?.trim())) return false;
  const second=parseStatement(pages.map(page=>page.ocr?{...page,text:page.checkText}:page),period,company);
  const valid=statement=>statement.opening!==null&&statement.closing!==null&&
    !statement.balanceIssues.length&&statement.rows.length>0&&statement.rows.every(row=>
      row.date?.startsWith(period+'-')&&signedCents(row)&&row.comment&&
      (!row.reviewReason||row.reviewReason==='Scan am Original prüfen.'))&&
    balanceCheck(statement.opening,statement.closing,totals(statement.rows).Bank)===0;
  const details=row=>[row.date,signedCents(row),row.comment,row.number,row.page,row.pages];
  if(!valid(primary)||!valid(second)||primary.opening!==second.opening||primary.closing!==second.closing||
      JSON.stringify(primary.rows.map(details))!==JSON.stringify(second.rows.map(details))) return false;
  for(const row of primary.rows){
    row.reviewReason='';
    row.autoChecked=true;
  }
  return true;
}

function automaticallyCheckCash(pages,rows,period,company) {
  if(!/\b(?:FAHRHAUS|FAEHRHAUS)\b/.test(normalize(company))) return null;
  const reports=[];
  const rowsByPage=new Map();
  for(const row of rows){
    if(!rowsByPage.has(row.page)) rowsByPage.set(row.page,[]);
    rowsByPage.get(row.page).push(row);
  }
  for(const page of pages){
    const candidates=rowsByPage.get(page.number)||[];
    if(!candidates.length) continue;
    const parse=text=>mgsFaehrhausReport({extractedText:text,batchYear:period.slice(0,4),batchMonth:period.slice(5,7)});
    const report=parse(page.text);
    if(!report.reliable||report.otherIn!==0||report.otherOut!==0) continue;
    if(page.ocr){
      const second=parse(page.checkText||'');
      if(!second.reliable||['date','number','sales','bank','opening','closing','otherIn','otherOut']
        .some(field=>report[field]!==second[field])) continue;
    }
    const opening=Math.round(report.opening*100),closing=Math.round(report.closing*100);
    if(candidates.length!==(report.bank?2:1)||candidates.some(row=>
      row.date!==report.date||row.number!==report.number||
      (row.reviewReason&&row.reviewReason!=='Scan am Original prüfen.'))||
      balanceCheck(opening,closing,totals(candidates).Kasse)!==0) continue;
    reports.push({date:report.date,number:report.number,opening,closing,candidates});
  }
  const numbers=new Set(reports.map(report=>report.number));
  if(!reports.length||numbers.size!==reports.length) return null;
  for(const report of reports) for(const row of report.candidates){
    row.reviewReason='';
    row.autoChecked=true;
  }
  let latest=null;
  const continuous=reports.every(report=>{
    const linked=!latest||latest.date<report.date&&latest.closing===report.opening&&Number(latest.number)+1===Number(report.number);
    latest=report;
    return linked;
  });
  if(!continuous||rows.some(row=>!row.autoChecked)) return null;
  return {opening:reports[0].opening,closing:latest.closing};
}

function automaticallyCheckReceipts(pages,rows,file,period,company) {
  const totalLine=/^\s*(?:gesamt(?:betrag|summe)|zahlbetrag|endbetrag|zu\s+zahlen|(?:brutto|summe|total)\s+(?:eur|€))\b\s*[:=]?\s*(.*)$/i;
  for(const page of pages.filter(page=>page.ocr&&page.checkText?.trim())){
    const first=rows.filter(row=>row.page===page.number);
    if(first.length!==1) continue;
    const [row]=first;
    if(row.splitKey||row.zGroup||row.reviewReason!=='Scan am Original prüfen.'||
        !row.date?.startsWith(period+'-')||!row.partner||!row.direction) continue;
    const second=cashRows({...page,text:page.checkText},file,period,company);
    if(second.length!==1||second[0].reviewReason!==row.reviewReason||
        ['date','direction','number','reference','partner','ggkto','comment'].some(key=>second[0][key]!==row[key])||
        signedCents(second[0])!==signedCents(row)) continue;
    const corroborated=[page.text,page.checkText].every(text=>{
      const amounts=new Set();
      for(const line of text.split(/\r?\n/)){
        const tail=line.match(totalLine)?.[1];
        if(!tail) continue;
        const amount=tail.match(new RegExp('^('+moneyPattern+')\\s*(?:€|EUR)?\\s*$','i'))?.[1];
        if(amount) amounts.add(readCents(amount.replace(/−/g,'-')));
      }
      return amounts.size===1&&amounts.has(Math.abs(signedCents(row)));
    });
    if(corroborated){row.autoChecked=true;row.reviewReason='';}
  }
}

async function narrowScanCanvas(page,pdfjs) {
  const operations=await page.getOperatorList();
  const images=[];
  operations.fnArray.forEach((op,index)=>{
    if(op===pdfjs.OPS.paintImageXObject) images.push(operations.argsArray[index]);
  });
  if(images.length!==1) return null;
  const [name,width,height]=images[0];
  if(!width||height/width<4.6) return null;
  const source=await new Promise(resolve=>page.objs.get(name,resolve));
  if(!source?.bitmap&&![2,3].includes(source?.kind)) return null;
  const canvas=document.createElement('canvas');
  canvas.width=width;canvas.height=height;
  const ctx=canvas.getContext('2d');
  if(source.bitmap) ctx.drawImage(source.bitmap,0,0,width,height);
  else {
    const image=ctx.createImageData(width,height);
    if(source.kind===3) image.data.set(source.data);
    else for(let input=0,output=0;input<source.data.length;input+=3,output+=4){
      image.data[output]=source.data[input];
      image.data[output+1]=source.data[input+1];
      image.data[output+2]=source.data[input+2];
      image.data[output+3]=255;
    }
    ctx.putImageData(image,0,0);
  }
  return canvas;
}

async function pdfPages(file,onPage,readAgain=false) {
  const pdfjs=await mgsGetPdf();
  const task=pdfjs.getDocument({data:new Uint8Array(await file.arrayBuffer()),isEvalSupported:false,
    standardFontDataUrl:mgsAsset('pdf/standard_fonts/'),cMapUrl:mgsAsset('pdf/cmaps/'),cMapPacked:true,
    wasmUrl:mgsAsset('pdf/wasm/'),iccUrl:mgsAsset('pdf/iccs/')});
  try {
    const pdf=await task.promise;
    if(pdf.numPages>200) throw Error('Bitte die PDF in Stapel mit jeweils höchstens 200 Seiten aufteilen.');
    const pages=[];
    for(let n=1;n<=pdf.numPages;n++){
      onPage(n,pdf.numPages);
      const page=await pdf.getPage(n);
      try {
        const viewport=page.getViewport({scale:1});
        const content=await page.getTextContent();
        const embedded=pdfTextLines(content.items);
        let text=embedded, ocr=false, checkText='', tall=viewport.height>4.6*viewport.width;
        if (text.replace(/\s/g,'').length<36 || !/\d/.test(text)||!/[a-zäöüß]{3}/i.test(text)) {
          ocr=true;
          let original=null;
          try{original=await narrowScanCanvas(page,pdfjs);}catch{}
          tall||=Boolean(original);
          const render=page.getViewport({scale:Math.min(tall?4.5:3,(tall?4800:2400)/Math.max(viewport.height,viewport.width))});
          const canvas=original||document.createElement('canvas');
          try {
            if(!original){
              canvas.width=Math.ceil(render.width);canvas.height=Math.ceil(render.height);
              await page.render({canvas,canvasContext:canvas.getContext('2d'),viewport:render}).promise;
            }
            text=(await mgsOCRImage(canvas,0,tall?'6':'11')).trim();
            if(readAgain) checkText=(await mgsOCRImage(canvas,0,tall?'11':'6')).trim();
            if(original&&tall&&mgsCashReportText(text)){
              const header=document.createElement('canvas');
              const height=Math.ceil(canvas.height*.24);
              header.width=canvas.width*2;header.height=height*2;
              try {
                header.getContext('2d').drawImage(canvas,0,0,canvas.width,height,0,0,header.width,header.height);
                const headerText=(await mgsOCRImage(header,0,'6')).trim();
                text+='\n--- MGS Zusatzlesung ---\n'+headerText;
              }finally{header.width=1;header.height=1;}
            }
          } finally { canvas.width=1;canvas.height=1; }
        }
        pages.push({text,checkText,embedded,number:n,ocr,tall});
      } finally { page.cleanup(); }
    }
    return pages;
  } finally { await task.destroy(); }
}

function pdfTextLines(items) {
  const lines=[];
  for(const item of items){
    if(!item.str?.trim()||!item.transform) continue;
    const [, , , , x,y]=item.transform;
    let line=lines.find(candidate=>Math.abs(candidate.y-y)<=2.4);
    if(!line){line={y,parts:[]};lines.push(line);}
    line.parts.push({x,text:item.str});
  }
  return lines.sort((a,b)=>b.y-a.y).map(line=>line.parts.sort((a,b)=>a.x-b.x).map(item=>item.text).join(' ').trim()).join('\n');
}
