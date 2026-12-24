/* Local PDF text extraction and photo OCR; suggestions are always reviewable. */
function mgsReadAmount(value){
  if(!value)return null;
  let t=String(value).replace(/[\s€$]/g,'').replace(/[Oo](?=\d|$)/g,'0');
  if(t.includes(',')&&t.includes('.'))t=t.lastIndexOf(',')>t.lastIndexOf('.')?t.replace(/\./g,'').replace(',','.'):t.replace(/,/g,'');
  else if(t.includes(','))t=t.replace(/\./g,'').replace(',','.');
  const n=Number(t);return Number.isFinite(n)?Math.round(n*100)/100:null;
}
function mgsValidDate(year,month,day){
  const y=Number(year),m=Number(month),d=Number(day),date=new Date(Date.UTC(y,m-1,d));
  return y>=2000&&y<=2099&&date.getUTCFullYear()===y&&date.getUTCMonth()===m-1&&date.getUTCDate()===d
    ?String(y)+'-'+String(m).padStart(2,'0')+'-'+String(d).padStart(2,'0'):'';
}
function mgsOcrDigits(value){
  return String(value||'').replace(/[OoQ]/g,'0').replace(/[Il|!]/g,'1').replace(/[Ss](?=\d|\s*[.,/:\-])/g,'5');
}
function mgsReceiptDate(lines){
  const candidates=[];
  lines.forEach((line,index)=>{
    if(/druckdat|druckzeit|\b(?:fällig|faellig|zahlbar bis|lieferdatum|leistungsdatum)\b/i.test(line))return;
    const clean=mgsOcrDigits(line).replace(/(?<=\d)[Il|!]/g,'1');
    const labelled=/\b(belegdatum|rechnungsdatum|datum|date)\b/i.test(clean),priority=index<12?index:(labelled?20+index:100+index);
    let m;
    const dmy=/(?:^|\D)(\d(?:\s*\d)?)\s*[.,/:\-]\s*(\d(?:\s*\d)?)\s*[.,/:\-]\s*(20\d{2}|\d{2,3})(?:\D|$)/g;
    while((m=dmy.exec(clean))){const raw=m[3].replace(/\s/g,''),y=raw.length===4?raw:'20'+raw.slice(-2),date=mgsValidDate(y,m[2].replace(/\s/g,''),m[1].replace(/\s/g,''));if(date)candidates.push({date,priority});}
    const ymd=/(?:^|\D)(20\d{2})\s*[.,/:\-]\s*(\d(?:\s*\d)?)\s*[.,/:\-]\s*(\d(?:\s*\d)?)(?:\D|$)/g;
    while((m=ymd.exec(clean))){const date=mgsValidDate(m[1],m[2].replace(/\s/g,''),m[3].replace(/\s/g,''));if(date)candidates.push({date,priority});}
  });
  return candidates.sort((a,b)=>a.priority-b.priority)[0]?.date||'';
}
function mgsAccountAllocations(lines){
  const rows=[];
  const add=(account,amount)=>{
    const value=mgsReadAmount(amount);
    if(!/^\d{3,8}$/.test(account||'')||account==='1000'||account==='1200'||value==null||value===0||Math.abs(value)>1000000)return;
    rows.push({account:String(account),amount:Math.abs(value)});
  };
  for(const raw of lines){
    const line=mgsOcrDigits(raw).replace(/\s+/g,' ').trim();let match;
    const direct=/(?:^|\s)(\d{3,8})\s*(?:=|:|\/|->)\s*(-?(?:\d{1,3}(?:[. ]\d{3})+|\d+)[,.]\s*\d{2})(?=\D|$)/g;
    while((match=direct.exec(line)))add(match[1],match[2]);
    const reverse=/(?:^|\s)(-?(?:\d{1,3}(?:[. ]\d{3})+|\d+)[,.]\s*\d{2})\s*(?:=|:|\/|->)\s*(\d{3,8})(?=\D|$)/g;
    while((match=reverse.exec(line)))add(match[2],match[1]);
    const labelled=line.match(/\b(?:ggkto|gegenkonto|sachkonto|kontierung)\b[^\d]{0,18}(\d{3,8})\b[^\d-]{0,12}(-?(?:\d{1,3}(?:[. ]\d{3})+|\d+)[,.]\s*\d{2})/i);
    if(labelled)add(labelled[1],labelled[2]);
  }
  const unique=[];for(const row of rows)if(!unique.some(item=>item.account===row.account&&Math.abs(item.amount-row.amount)<.005))unique.push(row);
  return unique;
}
function mgsAccountHint(lines){
  const known=new Set(['1000','1200','1360','1361','1362','1363','1364','1365','1366','1367','1381','1383','1571','1576','1701','1740','1742','1749','1780','1792','1800','1890','2308','3300','3400','4360','4380','4970','4980','730','75509','75804','79906','8300','8400','903830','904210','904220','904240','904250','904600','904810','904920','904930','904955','904980','4003300','4003400']);
  const labelled=[],found=[];
  for(const raw of lines){
    const line=raw.replace(/\s+/g,' ').trim();
    const explicit=line.match(/\b(?:ggkto|gegenkonto|sachkonto|kontierung)\b\s*(?:nr\.?|nummer)?\s*[:=\/>-]?\s*(\d{3,8})\b/i);
    if(explicit)labelled.push(explicit[1]);
    for(const pattern of [/^(\d{3,8})$/,/[=:/>]\s*(\d{3,8})\s*$/]){
      const match=line.match(pattern),value=match?.[1];
      if(value&&known.has(value))found.push(value);
    }
  }
  return labelled.length?[...new Set(labelled)][0]:found.length?[...new Set(found)][0]:'';
}
function mgsReceiptAmount(lines){
  const money='(-?(?:\\d{1,3}(?:[. ]\\d{3})+|\\d+)[,.]\\s*\\d{2})',amt=new RegExp(money,'g'),candidates=[];
  const veryStrong=/(ges\S{0,8}(?:umsat.|imsat.|betrag)|(?:umsatz|unsatz)\s+(?:auf|aut)\s+rechnung|rechnungsbetrag|zahlbetrag|endbetrag|endsumme|grand\s*total|summe\s*(?:eur|€)|total\s*(?:\/\s*€|eur|€))/i;
  const strong=/(zu\s+zahlen|brutto\s*(?:gesamt|total|:)|gesamtpreis|gesamt\s*eur|total|summe)/i;
  const bad=/(tse|signatur|transaktion|iban|telefon|steuer-?nr|ust-?id|gegeben|rückgeld|ruckgeld|zurück|zuruck|preisvorteil|offene\s+tische|korrekturen|pro\s+kunde|netto|mwst|ust\.?|steuer|exkl\.?)/i;
  lines.forEach((line,index)=>{
    const matches=[...line.matchAll(amt)];
    for(const match of matches){
      const value=mgsReadAmount(match[1]);
      if(!(value>0)||value>50000)continue;
      const nearby=lines.slice(Math.max(0,index-1),Math.min(lines.length,index+2)).join(' ');let score=0;
      if(veryStrong.test(line))score+=140;
      else if(veryStrong.test(nearby))score+=125;
      else if(strong.test(line))score+=95;
      else if(strong.test(nearby))score+=85;
      if(bad.test(line)||/saldo|bar[- ]*bewegung|kassenbestand|einzahl|auszahl|übertrag|uebertrag/i.test(line))score-=160;
      if(/%/.test(line)&&!veryStrong.test(line))score-=70;
      if(/\b(bar|cash|ec|karte)\b/i.test(line)&&!/(total|summe|gesamt)/i.test(line))score-=25;
      candidates.push({value,score,index});
    }
  });
  const ranked=candidates.filter(x=>x.score>=80).sort((a,b)=>b.score-a.score||a.index-b.index);
  if(!ranked.length)return {amount:null,ambiguous:false};
  const top=ranked[0],other=ranked.find(x=>x!==top&&x.score===top.score&&Math.abs(x.value-top.value)>.009);
  return {amount:top.value,ambiguous:Boolean(other)};
}
function mgsReadCashReportSales(lines) {
  const values=pattern=>new Set(lines.flatMap(line=>{
    const label=pattern.exec(line);
    if(!label)return [];
    const amount=line.slice(label.index+label[0].length).match(/^\s*[:=]?\s*((?:\d{1,3}(?:[. ]\d{3})+|\d+)[,.]\s*\d{2})(?!\d)/)?.[1];
    const value=mgsReadAmount(amount);
    return value>0&&value<=500000?[value]:[];
  }));
  const gross=values(/\b(?:summe\s+)?brutto\b/i);
  const sales=values(/\bverkauf\b/i);
  const taxRate=values(/^\s*(?:davon\s+)?MwSt\s*1\b/i);
  const corroborated=new Set([...gross].filter(v=>sales.has(v)||taxRate.has(v)));
  for(const v of sales)if(taxRate.has(v))corroborated.add(v);
  return corroborated.size===1?[...corroborated][0]:null;
}
function mgsParseReceipt(text){
  const lines=String(text||'').replace(/[\u2013\u2014]/g,'-').split(/\r?\n/).map(s=>s.replace(/\s+/g,' ').trim()).filter(Boolean);
  const joined=lines.join('\n'),result={},date=mgsReceiptDate(lines);
  if(date&&mgsDateSerial(date)!==null)result.date=date;
  const structured=mgsStructuredCashReport(joined);
  const reportValue=structured?mgsReadCashReportSales(lines):null;
  const parsedAmount=structured?{amount:reportValue,ambiguous:reportValue===null}:mgsReceiptAmount(lines);if(parsedAmount.amount!=null)result.amount=parsedAmount.amount;if(parsedAmount.ambiguous)result.amountAmbiguous=true;
  const money='(-?(?:\\d{1,3}(?:[. ]\\d{3})+|\\d+)[,.]\\s*\\d{2})',amt=new RegExp(money,'g');
  const taxLines=lines.filter(l=>/\b(ust\.?|mwst\.?|umsatzsteuer|mehrwertsteuer|vat)\b/i.test(l));
  for(const line of taxLines){const matches=[...line.matchAll(amt)];if(matches.length&&!/%\s*$/.test(line)){const value=mgsReadAmount(matches[matches.length-1][1]);if(value!=null&&value!==(result.amount??null)){result.vat=value;break;}}}
  const pay=lines.find(l=>/zahlungsart|zahlungsweise|bezahlt|payment/i.test(l))||'';
  if(/\b(kasse|bar|bargeld|cash)\b/i.test(pay)||lines.some(l=>/^bar(?:zahlung| bezahlt|\s*[:€])/i.test(l)))result.payment='Kasse';
  else if(/\b(bank|karte|ec|girocard|visa|mastercard|überweisung|uberweisung|card)\b/i.test(pay)||lines.some(l=>/^((ec|giro|kredit)karte|kartenzahlung)/i.test(l)))result.payment='Bank';
  const invoice=joined.match(/(?:rechnungs(?:nummer|nr\.?|[ -]?nr\.)|belegnummer|belegnr\.?|invoice\s*(?:no\.?|number))\s*[:#]?\s*([a-z0-9][a-z0-9._/-]{1,50})/i);
  if(invoice)result.invoiceNumber=invoice[1];
  const company=lines.find(l=>/^(firma|lieferant|händler|haendler|aussteller)\s*:/i.test(l));
  if(company)result.name=company.replace(/^[^:]+:\s*/,'').slice(0,100);
  else {
    const skip=/(rechnung|kassenbon|mgs.*test|fiktiv|steuer|datum|beleg|seite|https?:|www\.|straße|strasse|danke|willkommen|brutto|netto|summe|gesamtbetrag|zahlungsart|telefon|tel\.?|fax|iban|ust-?id|kunden?nr|markt\s*nr|filiale|öffnungszeiten)/i;
    const hint=/\b(gmbh|ug|ag|kg|ohg|e\.\s*k\.|mbh|restaurant|bäckerei|baeckerei|apotheke|markt|handel|service|shop|tankstelle|cafe|café)\b/i;
    const pool=lines.slice(0,12).map((line,index)=>({line,index,score:(hint.test(line)?5:0)+(index<4?3:0)+(line.length>=4&&line.length<=60?2:0)-(skip.test(line)?10:0)-(/^\d|[€@]|\d{2}[.\/-]\d{2}/.test(line)?5:0)}));
    const best=pool.filter(x=>x.score>0&&/[a-zäöüß]/i.test(x.line)).sort((a,b)=>b.score-a.score||a.index-b.index)[0];
    if(best&&hint.test(best.line)&&/[a-zäöüß]{3}/i.test(best.line)&&!skip.test(best.line))
      result.name=best.line.replace(/^[^a-zäöüß]+/i,'').slice(0,100);
  }
  if(/kassenbon|kassenbeleg|quittung/i.test(joined))result.kind='Kassenbon';else if(/rechnung|invoice/i.test(joined))result.kind='Rechnung';
  const allocations=mgsAccountAllocations(lines);if(allocations.length)result.accountAllocations=allocations;
  const accountHint=mgsAccountHint(lines);if(accountHint)result.accountHint=accountHint;
  return mgsApplyReceiptEvidence(result,joined);
}
function mgsBatchHints(filename){
  const raw=String(filename||'').replace(/\.[^.]+$/,' '),compact=raw.replace(/\D/g,'');
  let year='',month='';
  const ym=raw.match(/\b(20\d{2})[-_. ]?(0[1-9]|1[0-2])\b/),my=raw.match(/\b(0[1-9]|1[0-2])[-_. ]?(\d{2})\b/);
  if(ym){year=ym[1];month=ym[2];}else if(my){year='20'+my[2];month=my[1];}
  const payment=/\b(kasse|bar|cash)\b/i.test(raw)?'Kasse':/\b(bank|ec|karte|konto)\b/i.test(raw)?'Bank':'Ungeklärt';
  const name=raw.replace(/\b(20\d{2}[-_. ]?(?:0[1-9]|1[0-2])|(?:0[1-9]|1[0-2])[-_. ]?\d{2}|kasse|bar|cash|bank|ec|karte|konto|belege?|scan|sammel(?:datei|pdf)?)\b/gi,' ').replace(/[_-]+/g,' ').replace(/\s+/g,' ').trim();
  return {year,month,payment,name:name||'Beleg'};
}
function mgsHintedDate(text,hint){
  if(!hint?.year||!hint?.month)return '';
  const source=mgsOcrDigits(text).replace(/(?<=\d)[Il|!]/g,'1');
  const matches=[...source.matchAll(/(?:^|\D)(\d(?:\s*\d)?)\s*[.,/:\-]\s*(\d(?:\s*\d)?)(?:\s*[.,/:\-]\s*\d{2,4})?(?:\D|$)/g)];
  for(const match of matches){const day=match[1].replace(/\s/g,''),month=match[2].replace(/\s/g,'');if(String(Number(month)).padStart(2,'0')===hint.month){const date=mgsValidDate(hint.year,month,day);if(date)return date;}}
  return '';
}
function mgsCashReportText(text) {
  const value = String(text || '');
  if (/k[aä]s{1,2}enb[eo]r[ie]?\s*[ic]?[ct]h?t\s*(?:start|ende)/i.test(value)) return true;
  const signs = [/\b(?:tag\s+\d|(?:von|yor)\s*1)\b/i, /brutto|brut[yi]/i,
    /(?:start|end)sa[l1i]?d|bar[- ]?saldo/i, /(?:sonst|einzahl).*auszah|ausza[hl ]+ung an bank/i,
    /druckda|g\/v5[.,]/i];
  return signs.filter(sign => sign.test(value)).length >= 3;
}

function mgsRecognitionDateAdd(date, days) {
  const ms=Date.parse(date+'T12:00:00Z');
  return Number.isFinite(ms)?new Date(ms+days*86400000).toISOString().slice(0,10):'';
}
function mgsCashReportDate(text, year='', month='') {
  const segments=String(text||'').split(/\n(?:--- MGS Zusatzlesung ---)\n/g);
  const primary=segments[0].split(/\r?\n/).filter(Boolean).slice(0,20).join(' ');
  const headers=[primary,...segments.slice(1).map(s=>s.split(/\r?\n/).filter(Boolean).slice(0,17).join(' '))];
  const present = new Set(), proposals = new Set();
  const inPeriod = date => !!date && (!year || date.slice(0,4)===year) &&
    (!month || date.slice(5,7)===month);
  for (const header of headers) {
    const clean = header.split(/druckda/i)[0].replace(/[–—]/g,'-');
    const printed=[...clean.matchAll(/\b(\d{1,2})[.,]\s*(\d{1,2})[.,+]\s*(20\d{2})\s+(\d{2})\s*[:; .]\s*(\d{2})\s*[:; .]\s*(\d{2})\b/g)];
    const values=printed.map(x=>({date:mgsValidDate(x[3],x[2],x[1]),year:x[3],m:x[2],d:x[1],h:x[4],m1:x[5],s:x[6]}));
    for (let i=0;i<values.length-1;i++) {
      const first=values[i], next=values[i+1];
      if (inPeriod(first.date) && mgsRecognitionDateAdd(first.date,1)===next.date &&
          first.h==='06' && first.m1==='00' && next.h==='05' && next.m1==='59') present.add(first.date);
      if(first.h==='06'&&first.m1==='00'&&next.h==='05'&&next.m1==='59'&&next.date){
        const fromClosing=mgsRecognitionDateAdd(next.date,-1);
        if(inPeriod(fromClosing)&&Number(first.d)===Number(fromClosing.slice(8,10))&&Number(first.m)===Number(fromClosing.slice(5,7))) proposals.add(fromClosing);
      }
      if (year && month && first.m.padStart(2,'0')===month) {
        const byMonth=mgsValidDate(year,first.m,first.d);
        if (!byMonth) continue;
        const dayAfter=mgsRecognitionDateAdd(byMonth,1);
        if (Number(next.d)===Number(dayAfter.slice(8,10)) && Number(next.m)===Number(dayAfter.slice(5,7))) {
          proposals.add(byMonth);
        }
      }
    }
  }
  if(present.size===1 && (!proposals.size || proposals.has([...present][0]))) {
    return {date:[...present][0],verified:true};
  }
  if(!present.size && proposals.size===1) return {date:[...proposals][0],verified:false};
  return {date:'',verified:false};
}


function mgsStructuredCashReport(text) {
  if (/k[aä]s{1,2}enb[eo]r[ie]?\s*[ic]?[ct]h?t/i.test(text)) return true;
  return /\b(?:bar|[b8][a4]r)[- ]*(?:saldo|bewegung|starts[aä]ld|ends[aä]ld)/i.test(text) &&
    /\b(?:verkauf|kellner|zahlungsarten)\b/i.test(text);
}

function mgsApplyReceiptEvidence(guess,text,hints={}) {
  if (mgsStructuredCashReport(text)||hints.cashReport) {
    const lines=String(text||'').split(/\r?\n/).map(line=>line.trim()).filter(Boolean);
    const sales=mgsReadCashReportSales(lines);
    if(sales===null)delete guess.amount;
    else {guess.amount=sales;delete guess.amountAmbiguous;}
    const report=mgsCashReportDate(text,hints.year,hints.month);
    guess.kind='Kassenbericht';
    guess.name=hints.name&&hints.name!=='Beleg'?hints.name+' · Kassenbericht':'Kassenbericht';
    delete guess.vat;
    delete guess.invoiceNumber;
    delete guess.accountHint;
    delete guess.accountAllocations;
    guess.date=report.verified?report.date:'';
    guess.needsReview=true;
  } else {
    if (guess.date && ((hints.year && guess.date.slice(0,4)!==hints.year) ||
                       (hints.month && guess.date.slice(5,7)!==hints.month))) {
      guess.date='';
      guess.needsReview=true;
    }
  }
  if(guess.amountAmbiguous)delete guess.amount;
  return guess;
}


async function mgsGetPdf() {
  if (!mgsPdfLib) {
    const workerUrl=mgsAsset('pdf/pdf.worker.min.mjs');
    const compatibility=!Uint8Array.prototype.toHex || !Promise.withResolvers || !Map.prototype.getOrInsertComputed;
    if(!Map.prototype.getOrInsertComputed){
      Object.defineProperty(Map.prototype,'getOrInsertComputed',{configurable:true,writable:true,value:function(key,compute){
        if(this.has(key)) return this.get(key);
        const value=compute(key);
        this.set(key,value);
        return value;
      }});
    }
    if (!Uint8Array.prototype.toHex) {
      Object.defineProperty(Uint8Array.prototype,'toHex',{configurable:true,writable:true,value:function(){
        return Array.from(this,byte=>byte.toString(16).padStart(2,'0')).join('');
      }});
    }
    if (!Promise.withResolvers) {
      Promise.withResolvers=function(){
        let resolve,reject;
        const promise=new this((a,b)=>{resolve=a;reject=b;});
        return {promise,resolve,reject};
      };
    }
    const pdfjs=await import(mgsAsset('pdf/pdf.min.mjs'));
    pdfjs.GlobalWorkerOptions.workerSrc=workerUrl;
    // Run PDF.js in this realm when the worker would lack its required built-ins.
    if (compatibility) await import(workerUrl);
    mgsPdfLib=pdfjs;
  }
  return mgsPdfLib;
}
async function mgsGetOCR(slot=0){
  if(mgsOCRWorkers[slot])return await mgsOCRWorkers[slot];
  if(!globalThis.Tesseract){
    mgsOCRScriptPromise??=new Promise((resolve,reject)=>{const script=document.createElement('script');script.src=mgsAsset('ocr/tesseract.min.js');script.onload=resolve;script.onerror=()=>reject(Error('OCR-Dateien fehlen. Bitte den kompletten assets-Ordner veröffentlichen.'));document.head.append(script);});
    try{await mgsOCRScriptPromise;}catch(error){mgsOCRScriptPromise=null;throw error;}
  }
  const pending=globalThis.Tesseract.createWorker('eng',1,{workerPath:mgsAsset('ocr/worker.min.js'),corePath:mgsAsset('ocr/tesseract-core-lstm.js'),langPath:mgsAsset('ocr'),gzip:false,workerBlobURL:false,cacheMethod:'none',logger:()=>{},errorHandler:()=>mgsScanStatus('OCR konnte nicht geladen werden. Bitte Text und Angaben manuell prüfen.')});
  mgsOCRWorkers[slot]=pending;
  try{const worker=await pending;await worker.setParameters({tessedit_pageseg_mode:'6',preserve_interword_spaces:'1',user_defined_dpi:'300'});mgsOCRWorkers[slot]=worker;return worker;}catch(error){try{const worker=await pending;await worker.terminate();}catch{}mgsOCRWorkers[slot]=null;throw error;}
}
async function mgsOCRImage(blob,workerIndex=0,mode='6'){
  mgsCheckScanAbort();
  const worker=await mgsGetOCR(workerIndex);await worker.setParameters({tessedit_pageseg_mode:String(mode),preserve_interword_spaces:'1',user_defined_dpi:'300'});let input=blob;
  try{
    const image=await createImageBitmap(blob),maxSide=image.height>3*image.width?3800:2600,scale=Math.min(3,maxSide/Math.max(image.width,image.height),Math.max(1,1400/image.width));
    const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(image.width*scale));canvas.height=Math.max(1,Math.round(image.height*scale));
    const context=canvas.getContext('2d',{willReadFrequently:true});context.drawImage(image,0,0,canvas.width,canvas.height);image.close?.();
    const pixels=context.getImageData(0,0,canvas.width,canvas.height),data=pixels.data;
    for(let i=0;i<data.length;i+=4){const gray=.299*data[i]+.587*data[i+1]+.114*data[i+2],value=Math.max(0,Math.min(255,(gray-128)*1.45+128));data[i]=data[i+1]=data[i+2]=value;}
    context.putImageData(pixels,0,0);input=canvas;
  }catch{}
  const result=await worker.recognize(input);mgsCheckScanAbort();return result?.data?.text||'';
}


/* MMS TRANSFER export based on the supplied TRANSFER.CSV, never on the sample bookings. */
const mgsTransferHeader='Nr; Betrag; GGKto; KSt; Beleg; Datum; Konto; Skonto; Skonto-Konto; Abr; Kommentar; Faelligkeit; Valuta; UStID; Altteile';
const mgsTransferFormat='*** MMS GmbH *** Buchung Export/Import *** Format Version 1.4 *** 5-stellig, SKR03, WIN *****************;;;;;;;;;;;;;;';
const mgsDefaultGgkto='1792';
const mgsValidGgkto=value=>/^\d{1,8}$/.test(String(value??'').trim())&&Number(value)>0;
const mgsCommonAccounts=[['ARAG','4360'],['ALBIS','904810'],['SWB','904240'],['KNAPPSCHAFT','1749'],['AOK','1742'],['BARMER','1742'],['IKK','1742']];
const mgsNormalizeAccountText=s=>String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase().replace(/[^A-Z0-9+]+/g,' ').trim();
function mgsTransferAccount(text,company,payment,direction,privateRules=[]){
  const value=' '+mgsNormalizeAccountText(text)+' ',mandant=mgsNormalizeAccountText(company);
  const client=(privateRules||[]).find(x=>x.aliases?.some(a=>mgsNormalizeAccountText(a)===mandant));
  const matches=(client?.rules||[]).filter(r=>(!r.payment||r.payment===payment)&&(!r.direction||r.direction===direction)&&(r.terms||[]).some(a=>value.includes(' '+mgsNormalizeAccountText(a)+' ')));
  const specificity=r=>Math.max(...r.terms.filter(a=>value.includes(' '+mgsNormalizeAccountText(a)+' ')).map(a=>mgsNormalizeAccountText(a).length));
  const best=matches.length?Math.max(...matches.map(specificity)):0;
  const codes=[...new Set(matches.filter(r=>specificity(r)===best&&mgsValidGgkto(r.account)).map(r=>String(r.account).trim()))];if(codes.length===1)return codes[0];if(codes.length>1)return mgsDefaultGgkto;
  if(value.includes(' UMSATZ ERLOSE 7 '))return '8300';
  if(value.includes(' UMSATZ ERLOSE 19 '))return '8400';
  if(value.includes(' EC ZAHLUNG '))return '1361';
  if(mandant.includes('METAXA')){
    if(/\b(NEXI|TRANSACT|REA CARD)\b/.test(value))return '1361';
    if(value.includes(' DK SCHANKTECHNIK '))return '904250';
    if(value.includes(' TELEKOM '))return '904920';
    if(value.includes(' METEORA '))return '75509';
  }
  return mgsCommonAccounts.find(([term])=>value.includes(' '+term+' '))?.[1]||mgsDefaultGgkto;
}
function mgsCp1252(text){
  const extra='€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ',out=[];
  for(const char of text){const n=char.codePointAt(0);if(n<128||(n>=160&&n<=255))out.push(n);else{const ix=extra.indexOf(char);if(ix<0)throw Error('Zeichen „'+char+'“ ist nicht in Windows-1252 darstellbar. Bitte im Buchungstext korrigieren.');out.push(128+ix);}}
  return new Uint8Array(out);
}
function mgsTransferDate(date){return /^\d{4}-\d{2}-\d{2}$/.test(date||'')&&mgsDateSerial(date)!==null?date.slice(8,10)+'.'+date.slice(5,7)+'.'+date.slice(0,4):'';}
function mgsTransferAmount(cents){const n=Math.abs(cents),whole=String(Math.floor(n/100)).replace(/\B(?=(\d{3})+(?!\d))/g,'.');return(cents<0?'-':'')+whole+','+String(n%100).padStart(2,'0');}
function mgsTransferField(v,alwaysQuote=false){const s=String(v??'');if(/[\r\n]/.test(s))throw Error('Zeilenumbrüche in Buchungsfeldern sind nicht zulässig; bitte den betroffenen Text prüfen.');return alwaysQuote||/[;"]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s;}
function mgsTransferCents(amount){
  const scaled=Number(amount)*100,cents=Math.round(scaled);
  return Number.isSafeInteger(cents)&&cents>0&&Math.abs(scaled-cents)<1e-7?cents:null;
}
function mgsVerifyTransferBytes(bytes,rows){
  const csv=new TextDecoder('windows-1252',{fatal:true}).decode(bytes);
  const [format,header,...lines]=csv.split('\r\n');
  if(format!==mgsTransferFormat||header!==mgsTransferHeader||lines.pop()!==''||lines.length!==rows.length){
    throw Error('Die TRANSFER-Datei hat ungültige Kopfzeilen, Zeilenenden oder eine falsche Buchungsanzahl.');
  }
  for(const [index,line] of lines.entries()){
    const input=';'+line;
    const tokens=input.match(/;("(?:[^"\r\n]|"")*"|[^;"\r\n]*)(?=;|$)/g);
    const fields=tokens?.map(field=>{
      const value=field.slice(1);
      return value.startsWith('"')?value.slice(1,-1).replace(/""/g,'"'):value;
    });
    const r=rows[index];
    const expected=[r.nr||'',mgsTransferAmount(r.cents)+' €',r.ggkto,r.costCenter||'',r.number||'',r.dateText,r.account,r.skonto||'',r.skontoAccount||'',r.abr,r.comment,r.due||'',r.valueDate||'',r.vatId||'',r.oldParts||''];
    if(fields?.length!==15||tokens.join('')!==input||fields.some((value,i)=>value!==String(expected[i]))){
      throw Error('TRANSFER-Prüfung fehlgeschlagen bei Buchung '+(index+1)+' ('+(r.source||'ohne Dateiname')+').');
    }
  }
}
function mgsMakeTransfer(rows,company,year,nowDate=new Date()){
  if(!String(company||'').trim()||/[\r\n]/.test(company))throw Error('Bitte den Firmennamen des Mandanten angeben.');
  if(!/^20\d{2}$/.test(String(year)))throw Error('Bitte ein gültiges Wirtschaftsjahr wählen.');
  if(!rows.length)throw Error('Keine Buchungen ausgewählt.');
  const checked=rows.map((original,index)=>{
    const r={...original,ggkto:mgsValidGgkto(original.ggkto)?String(original.ggkto).trim():original.noDefaultAccount?'':mgsTransferAccount(original.comment,company,original.payment,original.direction,typeof mgsCustomer!=='undefined'?mgsCustomer?.transferRules:[])};
    const date=mgsTransferDate(r.date),amount=mgsTransferCents(r.amount),account=r.payment==='Kasse'?'1000':r.payment==='Bank'?'1200':'';
    if(!date||r.date.slice(0,4)!==String(year)||amount===null||!['in','out'].includes(r.direction)||!account||!mgsValidGgkto(r.ggkto)||!String(r.comment||'').trim()||r.reviewReason)throw Error('Buchung '+(index+1)+' ('+(r.source||'ohne Dateiname')+'): Mindestens eine Angabe konnte nicht sicher übernommen werden.');
    const cents=amount*(r.direction==='in'?1:-1);
    const abr = r.abr ?? Number(r.date.slice(5, 7));
    return {...r,index,cents,account,dateText:date,abr};
  });
  const cash=checked.filter(r=>r.account==='1000'),bank=checked.filter(r=>r.account==='1200').sort((a,b)=>a.date.localeCompare(b.date)||a.index-b.index),ordered=[...cash,...bank];
  const lines=[mgsTransferFormat,mgsTransferHeader];
  for(const r of ordered)lines.push([r.nr||'',mgsTransferAmount(r.cents)+' €',r.ggkto,r.costCenter||'',r.number||'',r.dateText,r.account,r.skonto||'',r.skontoAccount||'',r.abr,r.comment,r.due||'',r.valueDate||'',r.vatId||'',r.oldParts||''].map(v=>mgsTransferField(v)).join(';'));
  const bytes=mgsCp1252(lines.join('\r\n')+'\r\n');
  mgsVerifyTransferBytes(bytes,ordered);
  return {bytes,count:ordered.length,cash:cash.reduce((n,r)=>n+r.cents,0),bank:bank.reduce((n,r)=>n+r.cents,0)};
}
function mgsTransferRound(value){return Math.round(Number(value)*100)/100;}
function mgsTransferIsReport(d){return /(?:finanzbericht|tagesbericht|tagesabschluss|gesamtumsatz|verkäufe?\s*(?:19|7)\s*%|verka.{0,4}\s*(?:19|7)\s*%)/i.test(String(d?.extractedText||''));}
function mgsTransferMoneyValues(lines,start=0,end=lines.length){
  const pattern=/-?(?:\d{1,3}(?:[. ]\d{3})+|\d+)[,.]\s*\d{2}/g,values=[];
  for(let i=Math.max(0,start);i<Math.min(lines.length,end);i++){
    const add=token=>{const value=mgsReadAmount(token);if(value!=null&&value>0&&value<1000000&&!values.some(x=>x.index===i&&Math.abs(x.value-value)<.005))values.push({value,index:i});};
    for(const match of lines[i].matchAll(pattern))add(match[0]);
    for(const match of lines[i].matchAll(/\d+[,.]\s*\d{2}/g))add(match[0]);
  }
  return values;
}
function mgsTransferRateEvidence(gross,rate,values){
  const net=gross/(1+rate/100),tax=gross-net,nearest=target=>Math.min(...values.map(x=>Math.abs(x.value-target)),9999);let score=0;
  if(nearest(net)<=.15)score+=4;else if(nearest(net)<=1)score+=1;
  if(nearest(tax)<=.15)score+=4;else if(nearest(tax)<=1)score+=1;
  return score;
}
function mgsTransferSalesSplit(text,total){
  total=Number(total);if(!(total>0))return null;
  const lines=String(text||'').replace(/[\u2013\u2014]/g,'-').split(/\r?\n/).map(x=>x.replace(/\s+/g,' ').trim()).filter(Boolean);
  let start=lines.findIndex(x=>/steuern|verk.{0,8}\s*19\s*%|verk.{0,8}\s*7\s*%/i.test(x));if(start<0)return null;
  let end=lines.findIndex((x,i)=>i>start&&/(?:im\s+haus|außer\s+haus|ausser\s+haus|finanzwege|zahlungsarten)/i.test(x));if(end<0)end=Math.min(lines.length,start+32);
  const values=mgsTransferMoneyValues(lines,start,end).filter(x=>x.value<=total+.2),evidenceValues=mgsTransferMoneyValues(lines).filter(x=>x.value<=total+.2);if(!values.length&&!evidenceValues.length)return null;
  const labelled=rate=>{const rows=lines.filter(x=>new RegExp(rate+'\\s*%.*ink','i').test(x));if(!rows.length)return 0;const found=mgsTransferMoneyValues(rows).filter(x=>x.value<=total+.2).sort((a,b)=>b.value-a.value);return found[0]?.value||0;},label19=labelled(19),label7=labelled(7);
  if(label19&&label7&&Math.abs(label19+label7-total)<=.2)return {rate7:mgsTransferRound(label7),rate19:mgsTransferRound(label19)};
  const label19Score=label19?mgsTransferRateEvidence(label19,19,evidenceValues):0,label7Score=label7?mgsTransferRateEvidence(label7,7,evidenceValues):0;
  if(label19Score>=4&&label19Score>=label7Score&&total-label19>0)return {rate7:mgsTransferRound(total-label19),rate19:mgsTransferRound(label19)};
  if(label7Score>=4&&total-label7>0)return {rate7:mgsTransferRound(label7),rate19:mgsTransferRound(total-label7)};
  let best=null;
  for(let i=0;i<values.length;i++)for(let j=i+1;j<values.length;j++){
    const a=values[i].value,b=values[j].value,diff=Math.abs(a+b-total);if(diff>.2)continue;
    const scoreAB=mgsTransferRateEvidence(a,19,values)+mgsTransferRateEvidence(b,7,values),scoreBA=mgsTransferRateEvidence(b,19,values)+mgsTransferRateEvidence(a,7,values);
    const option=scoreAB>=scoreBA?{rate19:a,rate7:b,diff,score:scoreAB}:{rate19:b,rate7:a,diff,score:scoreBA};
    if(!best||option.diff<best.diff-.001||(Math.abs(option.diff-best.diff)<.001&&option.score>best.score))best=option;
  }
  if(best&&best.score>=4)return {rate7:mgsTransferRound(best.rate7),rate19:mgsTransferRound(best.rate19)};
  const rated=values.map(x=>({value:x.value,e19:mgsTransferRateEvidence(x.value,19,values),e7:mgsTransferRateEvidence(x.value,7,values)})),best19=[...rated].sort((a,b)=>b.e19-a.e19)[0],best7=[...rated].sort((a,b)=>b.e7-a.e7)[0];
  if(best19?.e19>=4&&total-best19.value>0)return {rate7:mgsTransferRound(total-best19.value),rate19:mgsTransferRound(best19.value)};
  if(best7?.e7>=4&&total-best7.value>0)return {rate7:mgsTransferRound(best7.value),rate19:mgsTransferRound(total-best7.value)};
  const single=values.filter(x=>Math.abs(x.value-total)<=.1).sort((a,b)=>Math.max(mgsTransferRateEvidence(b.value,19,values),mgsTransferRateEvidence(b.value,7,values))-Math.max(mgsTransferRateEvidence(a.value,19,values),mgsTransferRateEvidence(a.value,7,values)))[0];
  if(single){const e19=mgsTransferRateEvidence(single.value,19,values),e7=mgsTransferRateEvidence(single.value,7,values);if(Math.max(e19,e7)>=5)return e19>=e7?{rate7:0,rate19:mgsTransferRound(total)}:{rate7:mgsTransferRound(total),rate19:0};}
  return null;
}
function mgsTransferEcAmount(text,total){
  const lines=String(text||'').split(/\r?\n/).map(mgsOcrDigits),limit=Number(total)||Infinity;
  for(let i=0;i<lines.length;i++){
    if(!/\b(?:ec|ce|girocard|kreditkarte|kartenzahlung)\b/i.test(lines[i]))continue;
    const term=lines[i].search(/\b(?:ec|ce|girocard|kreditkarte|kartenzahlung)\b/i),source=(lines[i].slice(Math.max(0,term))+' '+(lines[i+1]||'')).replace(/(\d)[.,]\s*[.,](\d{2})/g,'$1,$2'),normal=source.match(/(?:\d{1,3}(?:[. ]\d{3})+|\d+)[,.]\s*\d{2}/g)||[];
    for(const token of normal){const value=mgsReadAmount(token);if(value>0&&value<=limit)return mgsTransferRound(value);}
    const loose=source.match(/\b(?:EC|CE|GIROCARD|KREDITKARTE|KARTENZAHLUNG)\D{0,8}(\d{1,6})\D{1,4}(\d{2})/i);if(loose){const value=Number(loose[1]+'.'+loose[2]);if(value>0&&value<=limit)return mgsTransferRound(value);}
    const compact=source.match(/\b(?:EC|CE)\b[^\n]{0,20}/i)?.[0]?.replace(/\D/g,'')||'',variants=compact.endsWith('6')?[compact.slice(0,-1),compact]:[compact,compact.slice(0,-1)];for(const digits of variants)if(digits.length>=4){const value=Number(digits)/100;if(value>0&&value<=limit)return mgsTransferRound(value);}
  }
  return 0;
}
function mgsTransferZBon(text){const match=String(text||'').match(/\b(?:z[- ]?bon|zbon|abschluss[- ]?nr\.?|bon[- ]?nr\.?)\D{0,16}(\d{1,6})\b/i);return match?.[1]||'';}
function mgsTransferDateAdd(date,days){const value=new Date(date+'T12:00:00Z');if(Number.isNaN(value.getTime()))return '';value.setUTCDate(value.getUTCDate()+days);return value.toISOString().slice(0,10);}
function mgsTransferDateGap(a,b){return Math.round((Date.parse(b+'T12:00:00Z')-Date.parse(a+'T12:00:00Z'))/86400000);}
function mgsTransferDirection(d,text){
  const value=String(text||'');if(Number(d.amount)<0)return 'out';
  if(mgsTransferIsReport(d)||/\b(einnahme|zahlungseingang|einlage|gutschrift|kartengutschrift|umsatzerlös|verkauf|auszahlung\s+(?:nexi|transact|rea))\b/i.test(value))return 'in';
  if(/\b(ausgabe|zahlungsausgang|entnahme|rechnung|kassenbon|kassenbeleg|quittung|einkauf|lohn|gehalt|gebühr|lastschrift|mahnung|abbuchung)\b/i.test(value))return 'out';
  if(d.payment==='Kasse')return 'out';
  if(d.payment==='Bank'&&/\b(nexi|transact|rea card)\b/i.test(value))return 'in';
  return '';
}
function mgsTransferComment(d){
  const name=String(d.name||d.batchName||d.file||'Beleg').trim(),invoice=String(d.invoiceNumber||'').trim();
  if(invoice&&/\b(spartacus|edeka\s+foodservice|meteora)\b/i.test(name)&&!name.includes(invoice))return (name+' '+invoice).slice(0,180);
  return name.slice(0,180);
}
function mgsTransferNewRow(d,blank=false,overrides={}){
  const comment=overrides.comment||mgsTransferComment(d),payment=['Kasse','Bank'].includes(overrides.payment||d.payment)?(overrides.payment||d.payment):'',direction=overrides.direction||mgsTransferDirection(d,(d.extractedText||'')+'\n'+comment),company=$('mgsTransferCompany')?.value?.trim()||mgsCustomer?.company||'',rawHint=(overrides.ggkto??d.accountHint)||'',hint=mgsValidGgkto(rawHint)?String(rawHint).trim():'',rawAmount=overrides.amount??d.amount;
  const amount=blank||rawAmount==null||rawAmount===''?'':String(Math.abs(Number(rawAmount)));
  const account=overrides.noDefaultAccount?'':mgsTransferAccount(comment,company,payment,direction,mgsCustomer?.transferRules);
  const ggkto=hint||(account===mgsDefaultGgkto&&mgsTransferCents(amount)===null?'':account);
  return {id:d.id,source:overrides.source||d.file||'',date:overrides.date??(d.transferDate||d.date||''),amount,direction,payment,ggkto,number:overrides.number??d.transferNumber??d.invoiceNumber??'',comment,include:overrides.include??true,accountEdited:Boolean(hint),reviewReason:overrides.reviewReason||'',noDefaultAccount:Boolean(overrides.noDefaultAccount)};
}
function mgsCashLineAmount(lines, pattern, {positive = false} = {}) {
  const values = new Set();
  for (const line of lines) {
    const match = line.match(pattern);
    if (!match) continue;
    const tail = line.slice(match.index + match[0].length);
    const raw = tail.match(/[-−~“]?\s*(?:\d{1,3}(?:[. ]\d{3})+|\d+)\s*[.,;]+\s*\d{2}(?!\d)/)?.[0];
    if (!raw) continue;
    const number = mgsReadAmount(raw.replace(/[−~“]/g,'-').replace(/[,;]+(?=\s*\d{2}\s*$)/, ',').replace(/[.,;]{2,}/g, ',').replace(';', ','));
    if (number !== null && Math.abs(number) < 500000) values.add(positive ? Math.abs(number) : number);
  }
  return values.size === 1 ? [...values][0] : null;
}

function mgsFaehrhausReport(d) {
  const value = String(d.extractedText || '').replace(/[–—]/g,'-');
  const lines = value.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const read = (pattern, config) => mgsCashLineAmount(lines, pattern, config);
  const positive = {positive: true};
  const gross = read(/(?:sum[mn][ea]?\s+)?brutto\b/i, positive);
  const sold = read(/\bverkauf\b/i, positive);
  const tax1 = read(/^\s*(?:davon\s+)?[mw]{1,2}st\s*[1!](?!\d)/i, positive);
  const sales = sold !== null && (sold === gross || sold === tax1) ? sold :
    gross !== null && gross === tax1 ? gross : sold ?? gross ?? tax1;
  const reportedBank = read(/\bausza[h1l\s]+ung\s+an\s+bank\b/i, positive);
  const signedBank = read(/\b[a-zäöü]{3,18}lung\s+an\s+bank\b/i);
  const header = lines.slice(0,24).filter(l=>!/druckdat/i.test(l)).join(' ');
  const reportDate = mgsCashReportDate(value,d.batchYear,d.batchMonth);
  const date = reportDate.date;
  const tags = [...new Set([...header.matchAll(/\bTag\s+(\d{1,6})(?!\d)\b/gi)].map(m=>m[1]))];
  const number = tags.length===1 ? tags[0] : '';
  const opening = read(/\bBAR[- ]*Startsa\s*l\s*do\b/i);
  const closing = read(/\bBAR[- ]*Endsa\s*l\s*do\b/i);
  const movement = read(/\bBAR[- ]*Be\s*wegung\b/i);
  const otherOut = read(/\bSonstige\s+Auszahlungen\b/i, positive);
  const otherIn = read(/\bSonstige\s+Einzahlungen\b/i, positive);
  const bank = reportedBank ?? (signedBank!==null&&signedBank<0&&/\bKonto\s+1360\b/i.test(value)?-signedBank:null) ?? (otherOut===0 && otherIn===0 && /\bKonto\s+1360\b/i.test(value)
    ? read(/^[-~ ]*E\s*\/\s*A\b/i, positive) : null);
  const balanced = [opening,closing,movement,sales,bank,otherOut,otherIn].every(v=>v!==null) &&
    Math.round((closing-opening)*100) === Math.round(movement*100) &&
    Math.round((sales-bank-otherOut+otherIn)*100) === Math.round(movement*100);
  // The printed VAT total and the split are checked independently of the sales value.
  const tax = read(/\bausgew\S*\s+m[wuv]st\s*1\b/i, positive);
  const single19 = tax1 === sales && sales > 0 && tax !== null &&
    Math.abs(Math.round(sales*19/119*100)-Math.round(tax*100))<=1 &&
    [0,2,3].every(index=>read(new RegExp('^\\s*(?:davon\\s+)?m[wuv]st\\s*'+index+'\\b','i'),positive)===0);
  const reliable = reportDate.verified && number && balanced && single19 && (sold===sales || gross===sales);
  return {date,dateVerified:reportDate.verified,number,sales,bank,otherOut,otherIn,opening,closing,single19,reliable};
}

function mgsIsFaehrhausCash(d) {
  const batch=mgsNormalizeAccountText(d.batchName||d.file);
  const company=mgsNormalizeAccountText($('mgsTransferCompany')?.value||mgsCustomer?.company);
  return d.payment==='Kasse' && [batch,company].some(name=>/\b(?:FAHRHAUS|FAEHRHAUS)\b/.test(name));
}

function mgsFaehrhausCashRows(d) {
  const text=String(d.extractedText||'');
  const page=d.batchPage ? 'Seite '+d.batchPage : (d.file||'Kassenbeleg');
  // A bank receipt showing a credit on the bank account is supporting evidence only in a Kasse upload.
  if (/gebucht\s+werden\s*:/i.test(text) && /bremen|sparkasse|quittung/i.test(text)) return [];
  if (!mgsCashReportText(text) && !d.batchTallSlip) {
    const payout=/s[oa]nst[i1l]?g[e3]?\s+auszahlung|auszahlung[^\n]{0,20}betrag/i.test(text);
    const date=d.date && (!d.batchYear || d.date.slice(0,4)===d.batchYear) && (!d.batchMonth || d.date.slice(5,7)===d.batchMonth) ? d.date : '';
    const amount=payout ? mgsCashLineAmount(text.split(/\r?\n/),/\bbetrag\b/i,{positive:true}) : null;
    const label=/\bBAUMARKT\b/i.test(text) ? 'Baumarkt' :
      /\b(?:SABINE|GEHALT)\b/i.test(text) && payout ? 'Gehalt' : 'Kassenbeleg';
    return [mgsTransferNewRow(d,amount===null,{
      source:page+' · '+label, amount, direction:'out',comment:label,date,number:'',
      ggkto:label==='Gehalt'?'1740':'',
      reviewReason:'Zusatzbeleg prüfen: Datum, Belegnummer, Gegenkonto und mögliche Doppelbuchung mit dem Kassenbericht abgleichen.'
    })];
  }
  const report=mgsFaehrhausReport(d);
  const reason=report.reliable ? '' : [
    !report.date ? 'Berichtsdatum nicht sicher lesbar.' : !report.dateVerified ? 'Vorgeschlagenes Berichtsdatum mit dem Ausdruck abgleichen.' : '',
    !report.number ? 'Belegnummer nicht sicher lesbar.' : '',
    !report.single19 ? 'Steuersatz und Erlöskonto mit dem Bericht abgleichen.' : '',
    report.bank===null?'Bankeinzahlung am Bericht prüfen.':'',
    'Umsatz, Zahlungen und BAR-Saldo mit dem Original prüfen.'
  ].filter(Boolean).join(' ');
  const shared={date:report.date,number:report.reliable?report.number:'',reviewReason:reason};
  const rows=[mgsTransferNewRow(d,report.sales===null,{
    ...shared,source:page+' · Umsatz',amount:report.sales,direction:'in',
    ggkto:report.single19?'8400':'',noDefaultAccount:!report.single19,comment:report.single19?'Umsatz 19%':'Umsatz laut Kassenbericht'
  })];
  const mentionsBankPayout=/\bausza[h1l\s]+ung\s+an\s+b(?:ank\b|\s*\n\s*ank\b)/i.test(text);
  if (report.bank>0||report.bank===null&&mentionsBankPayout) rows.push(mgsTransferNewRow(d,report.bank===null,{
    ...shared,source:page+' · Bankeinzahlung',amount:report.bank,direction:'out',
    ggkto:'1360',comment:'Bankeinzahlung'
  }));
  // Detailed payouts are entered from their supporting slips; the subtotal is not an additional payout.
  if (report.otherIn>0 || report.otherOut>0) {
    const note='Sonstige Ein- oder Auszahlungen mit den Einzelbelegen abgleichen. Die Summe der Auszahlungen nicht zusätzlich buchen.';
    for (const row of rows) row.reviewReason=[row.reviewReason,note].filter(Boolean).join(' ');
  }
  return rows;
}
function mgsTransferRowsForDoc(d){
  if(mgsIsFaehrhausCash(d))return mgsFaehrhausCashRows(d);
  if(!d.history?.length&&mgsStructuredCashReport(d.extractedText||'')) {
    return [mgsTransferNewRow(d,d.amount==null,{date:d.date||'',direction:'in',
      comment:'Kassenbericht prüfen',ggkto:'',noDefaultAccount:true,
      reviewReason:'Berichtsdatum, Umsatz und weitere Kassenbewegungen mit dem Original abgleichen.'})];
  }
  if(mgsTransferIsReport(d)&&Number(d.amount)>0){
    const split=mgsTransferSalesSplit(d.extractedText,d.amount),rows=[];
    if(split){
      if(split.rate7>0)rows.push(mgsTransferNewRow(d,false,{source:(d.file||'')+' · Umsatz 7%',amount:split.rate7,direction:'in',comment:'Umsatz Erlöse 7%',ggkto:'8300'}));
      if(split.rate19>0)rows.push(mgsTransferNewRow(d,false,{source:(d.file||'')+' · Umsatz 19%',amount:split.rate19,direction:'in',comment:'Umsatz Erlöse 19%',ggkto:'8400'}));
      const ec=mgsTransferEcAmount(d.extractedText,d.amount);if(ec>0)rows.push(mgsTransferNewRow(d,false,{source:(d.file||'')+' · EC Zahlung',amount:ec,direction:'out',comment:'EC Zahlung',ggkto:'1361'}));
      return rows;
    }
  }
  const allocations=Array.isArray(d.accountAllocations)?d.accountAllocations.filter(x=>/^\d{3,8}$/.test(String(x.account))&&Number(x.amount)>0):[];
  if(allocations.length){
    const receiptCents=mgsTransferCents(d.amount),parts=allocations.map(item=>mgsTransferCents(item.amount));
    const difference=receiptCents===null?null:Math.abs(parts.reduce((sum,cents)=>sum+cents,0)-receiptCents);
    let reviewReason='';
    if(difference===null||parts.includes(null)||allocations.length!==d.accountAllocations.length)reviewReason='Kontierungsaufteilung mit dem Originalbeleg abgleichen.';
    else if(difference!==0)reviewReason='Kontierungssumme weicht um '+mgsTransferAmount(difference)+' € vom Beleg ab.';
    return allocations.map((item,index)=>mgsTransferNewRow(d,false,{source:(d.file||'')+' · Kontierung '+(index+1),amount:item.amount,ggkto:String(item.account),reviewReason}));
  }
  return [mgsTransferNewRow(d)];
}
function mgsTransferComplete(r){return Boolean(mgsTransferDate(r.date)&&mgsTransferCents(r.amount)!==null&&['in','out'].includes(r.direction)&&['Kasse','Bank'].includes(r.payment)&&mgsValidGgkto(r.ggkto)&&String(r.comment||'').trim()&&!r.reviewReason);}

const mgsCashAuditAttachment = 'mgs-gepruefter-kassenstapel-v1.json';
let mgsVerifiedCash = null;

function mgsValidateVerifiedCash(data, pageCount) {
  const fail = () => { throw Error('Die Prüfdaten passen nicht zum PDF oder der Kassenabgleich stimmt nicht.'); };
  if (data?.version !== 1 || typeof data.company !== 'string' || !data.company.trim() ||
      data.company.length>120 || typeof data.period!=='string' || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(data.period) ||
      !Number.isInteger(data.pages) || data.pages !== pageCount || pageCount < 1 ||
      !Array.isArray(data.days) || !data.days.length || data.days.length > 31 ||
      !Array.isArray(data.rows) || !data.rows.length || data.rows.length > 2000) fail();
  let end = null, previousDate = '', amount = 0;
  const reports = new Map(), reportPages = new Set(), numbers = new Set(), movement = new Map();
  for (const day of data.days) {
    if (!day || !mgsTransferDate(day.date) || !day.date.startsWith(data.period+'-') ||
        day.date <= previousDate || !/^\d{1,12}$/.test(day.number) || numbers.has(day.number) ||
        !Number.isInteger(day.page) || day.page < 1 || day.page > pageCount || reportPages.has(day.page) ||
        !Number.isSafeInteger(day.opening) || !Number.isSafeInteger(day.closing) ||
        (end !== null && day.opening !== end)) fail();
    previousDate = day.date;
    end = day.closing;
    reports.set(day.date, day);
    reportPages.add(day.page);
    numbers.add(day.number);
  }
  const rows = data.rows.map(row => {
    const day = reports.get(row?.date);
    if (!day || row.number !== day.number || row.payment !== 'Kasse' ||
        !Number.isSafeInteger(row.cents) || row.cents === 0 || !mgsValidGgkto(row.ggkto) ||
        typeof row.comment !== 'string' || !row.comment.trim() || row.comment.length>1500 ||
        !['nr','costCenter','skonto','skontoAccount'].every(key => typeof row[key] === 'string' && row[key].length<=20) ||
        !Array.isArray(row.evidence) || !row.evidence.length ||
        row.evidence.some(page=>!Number.isInteger(page)||page<1||page>pageCount) ||
        !row.evidence.includes(day.page)) fail();
    amount += row.cents;
    const sum = (movement.get(row.date) ?? 0) + row.cents;
    if (!Number.isSafeInteger(sum) || !Number.isSafeInteger(amount)) fail();
    movement.set(row.date,sum);
    return {
      nr:row.nr, amount:Math.abs(row.cents)/100, direction:row.cents>0?'in':'out',
      ggkto:String(row.ggkto), costCenter:row.costCenter, number:row.number, date:row.date,
      payment:'Kasse', skonto:row.skonto, skontoAccount:row.skontoAccount, comment:row.comment,
      source:'PDF-Seite '+row.evidence.join(', '), include:true, accountEdited:true, reviewReason:''
    };
  });
  for (const day of data.days) {
    if (!movement.has(day.date) || movement.get(day.date)!==day.closing-day.opening) fail();
  }
  const opening = data.days[0].opening;
  if (opening + amount !== end) fail();
  const result = mgsMakeTransfer(rows,data.company,data.period.slice(0,4));
  if (result.cash !== amount || result.count !== rows.length || result.bank !== 0) fail();
  return {company:data.company,period:data.period,opening,closing:end,rows,reportCount:data.days.length,result};
}

async function mgsReadVerifiedCashPdf(file) {
  if (!file || !/\.pdf$/i.test(file.name) || !file.size || file.size>60*1024*1024) {
    throw Error('Bitte das geprüfte Kassen-PDF aus dem Update-Paket auswählen.');
  }
  const pdfjs=await mgsGetPdf();
  const pdfBytes=await file.arrayBuffer();
  const task=pdfjs.getDocument({data:new Uint8Array(pdfBytes.slice(0)),isEvalSupported:false});
  try {
    const pdf=await task.promise;
    const attachment=(await pdf.getAttachments())?.[mgsCashAuditAttachment];
    if (!attachment?.content?.length || attachment.content.length>1024*1024) {
      throw Error('Dieses PDF enthält keine geprüften Stapeldaten. Wähle das geprüfte PDF aus dem Update-Paket.');
    }
    const raw=new TextDecoder('utf-8',{fatal:true}).decode(attachment.content);
    let data;
    try { data=JSON.parse(raw); } catch { throw Error('Die Prüfdaten im PDF können nicht gelesen werden.'); }
    if (!Number.isSafeInteger(data?.sourceLength) || data.sourceLength<1 || data.sourceLength>=pdfBytes.byteLength ||
        !/^[a-f0-9]{64}$/.test(data.sourceHash) || !globalThis.crypto?.subtle) {
      throw Error('Die Zuordnung zum Original-PDF konnte nicht geprüft werden.');
    }
    const originalHash=await globalThis.crypto.subtle.digest('SHA-256',pdfBytes.slice(0,data.sourceLength));
    const hash=Array.from(new Uint8Array(originalHash),byte=>byte.toString(16).padStart(2,'0')).join('');
    if (hash!==data.sourceHash) throw Error('Die Stapeldaten stammen von einem anderen Original-PDF.');
    return mgsValidateVerifiedCash(data,pdf.numPages);
  } finally { await task.destroy(); }
}

