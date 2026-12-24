'use strict';

const localMonth = () => {
  const d=new Date();
  return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0');
};
const state={company:'',period:localMonth(),plan:'datev',files:[],balances:{},rules:{},history:{}};
const notice=$('storageNotice');
let db=null, processing=false, stream=null, photos=[], snapshotBusy=false;
const cacheUrls=new Map();
const workspaceKey=()=>normalize(state.company)+'|'+state.period;
const clientKey=()=>normalize(state.company);
const currentFiles=()=>state.files.filter(f=>f.workspace===workspaceKey());
const hasSort=()=>state.plan!=='basic';
const hasExport=()=>state.plan==='datev';
const money=n=>mgsTransferAmount(n)+' €';
const node=(tag,text,className)=>{
  const element=document.createElement(tag);
  if(text!==undefined) element.textContent=text;
  if(className) element.className=className;
  return element;
};
const button=(text,action)=>{
  const item=node('button',text,'secondary');
  item.type='button';
  item.addEventListener('click',action);
  return item;
};

function openStorage() {
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open('mgs-digital-neu',1);
    req.onupgradeneeded=()=>req.result.createObjectStore('session');
    req.onerror=()=>reject(req.error);
    req.onsuccess=()=>resolve(req.result);
  });
}

function storage(mode,value) {
  return new Promise((resolve,reject)=>{
    const transaction=db.transaction('session',mode);
    const store=transaction.objectStore('session');
    const req=mode==='readonly'?store.get('active'):store.put(value,'active');
    transaction.oncomplete=()=>resolve(req.result);
    transaction.onabort=transaction.onerror=()=>reject(transaction.error||req.error);
  });
}

async function persist() {
  if(!db) return;
  try { await storage('readwrite',state); notice.hidden=true; }
  catch { notice.hidden=false;notice.textContent='Der Browser konnte die Änderungen nicht speichern. Sie sind derzeit nur in diesem Tab verfügbar.'; }
}

function syncProfile() {
  $('company').value=state.company;
  $('period').value=state.period;
  $('plan').value=state.plan;
  mgsCustomer={company:state.company,transferRules:state.rules[clientKey()]||[]};
}

function contextReady() {
  if (!state.company.trim()||!/^20\d\d-(0[1-9]|1[0-2])$/.test(state.period)) {
    $('uploadStatus').textContent='Bitte Mandant und Buchungsmonat eintragen.';
    (!state.company.trim() ? $('company') : $('period')).focus();
    return false;
  }
  return true;
}

function sourceUrl(file,page) {
  if(!cacheUrls.has(file.id)) cacheUrls.set(file.id,URL.createObjectURL(file.blob));
  return cacheUrls.get(file.id)+(page&&/\.pdf$/i.test(file.name)?'#page='+page:'');
}

function linkTo(file,page,label) {
  const a=node('a',label,'evidence');
  a.href=sourceUrl(file,page);
  a.target='_blank';
  a.rel='noopener';
  return a;
}

function activeData() {
  const files=currentFiles();
  const history=state.history[clientKey()]||[];
  const previous=state.files.filter(f=>f.client===clientKey()&&f.period<state.period)
    .flatMap(f=>f.rows.filter(r=>!r.ignored&&!r.reviewReason&&mgsTransferComplete(r)));
  const records=files.flatMap(f=>f.rows.map(row=>({...row,record:f})));
  attachBankEvidence(records);
  const duplicateCandidates=new Map(), duplicates=new Map();
  const active=records.filter(r=>!r.ignored&&r.kind!=='evidence');
  for(const row of active){
    const hits=findDuplicate(row,active,[...history,...previous]);
    if(hits.length!==1) continue;
    const bank=hits[0];
    duplicateCandidates.set(row.id,bank);
    if(!row.verified&&!row.splitKey&&row.bankEvidence&&!row.scanEvidence&&mgsTransferComplete(bank)&&!row.keepDuplicate) duplicates.set(row.id,bank);
  }
  const exportRows=active.filter(r=>!duplicates.has(r.id));
  const pending=exportRows.filter(r=>!mgsTransferComplete(r)||!r.date.startsWith(state.period+'-'));
  return {files,records,exportRows,pending,duplicates,duplicateCandidates,sums:totals(exportRows)};
}

function updateSummary(data=activeData()) {
  $('totalCount').textContent=data.exportRows.length;
  $('cashSum').textContent=money(data.sums.Kasse);
  $('bankSum').textContent=money(data.sums.Bank);
  const pendingIds=new Set(data.pending.map(row=>row.id));
  const checked=data.exportRows.filter(row=>row.autoChecked&&!pendingIds.has(row.id)).length;
  $('reviewCount').textContent=(checked?checked+' automatisch abgeglichen · ':'')+data.pending.length+' offen';
  $('matchStatus').textContent=data.duplicates.size?data.duplicates.size+' doppelte Barbuchung(en) vom Stapel abgezogen. Die Bankbuchung bleibt erhalten.':'';
  return data;
}

function balanceInputs(data) {
  const wrapper=$('balances');
  wrapper.replaceChildren();
  const workspaceBalances=state.balances[workspaceKey()]||{};
  for (const kind of ['Kasse','Bank']){
    const box=node('div',undefined,'balance');
    const heading=node('h3',kind);
    const current=workspaceBalances[kind]||{};
    const audited=data.files.filter(f=>f.kind===kind&&f.audit);
    const suggestion=audited.length===1?audited[0].audit:{};
    box.append(heading);
    for(const [key,label] of [['opening','Anfangsbestand'],['closing','Endbestand']]){
      const group=node('label',label),input=node('input');
      input.inputMode='decimal';
      input.value=current[key]??(suggestion[key]==null?'':mgsTransferAmount(suggestion[key]));
      input.placeholder='0,00';
      input.addEventListener('change',()=>{
        state.balances[workspaceKey()]??={};
        const entry=state.balances[workspaceKey()][kind]??={};
        entry[key]=input.value.trim();
        balanceInputs(activeData());
        void persist();
      });
      group.append(input);box.append(group);
    }
    const opening=balanceValue(current,'opening',suggestion),closing=balanceValue(current,'closing',suggestion);
    const difference=balanceCheck(opening,closing,data.sums[kind]);
    const status=difference===null?'Bestände offen':
      difference===0?'Saldo stimmt.':'Differenz '+money(difference);
    box.append(node('p',status,'muted'));wrapper.append(box);
  }
}

function balanceValue(current,key,suggestion) {
  return current[key]===undefined?suggestion[key]??null:readCents(current[key]);
}

function renderRows(data) {
  const wrapper=$('rows');
  const filter=$('filter').value;
  const pendingIds=new Set(data.pending.map(row=>row.id));
  wrapper.replaceChildren();
  for(const row of data.records){
    const deferred=pendingIds.has(row.id);
    if(filter==='review'&&!deferred||filter==='cash'&&row.payment!=='Kasse'||filter==='bank'&&row.payment!=='Bank') continue;
    const source=row.record.rows.find(r=>r.id===row.id);
    const duplicate=data.duplicates.get(row.id);
    const candidate=data.duplicateCandidates.get(row.id);
    const card=node('article',undefined,'booking'+(deferred?' review':''));
    const title=node('div',undefined,'section-title');
    title.append(node('strong',row.source),linkTo(row.record,row.page,row.pages?.length>1?'Seiten '+row.pages.join('–'):'Original öffnen'));
    card.append(title);
    if(row.kind==='evidence'){
      const details=[row.comment,row.documentDate?mgsTransferDate(row.documentDate)+' (Belegdatum)':'Belegdatum offen',
        signedCents(row)===null?'Betrag offen':money(signedCents(row)),row.number?'Beleg '+row.number:'',row.ggkto?'Gegenkonto '+row.ggkto:''].filter(Boolean);
      card.append(node('p',details.join(' · ')));
      if(row.markings) card.append(node('p','Kontierungsvermerk: '+row.markings.replace(/\s+/g,' '),'muted'));
      card.append(node('p',row.bankBookingDate?'Mit Bankbuchung vom '+mgsTransferDate(row.bankBookingDate)+' abgeglichen.':'Beleg erfasst. Das Buchungsdatum der Zahlung steht im Kontoauszug.','muted'));
      wrapper.append(card);
      continue;
    }
    if(row.ignored||duplicate){
      card.append(node('p',row.ignored?'Als Nachweis abgelegt.':('Doppelte Barbuchung ermittelt. Bankbuchung vom '+mgsTransferDate(duplicate.date)+' bleibt im Abgleich.')));
      card.append(button('Wieder aufnehmen',()=>{source.ignored=false;source.keepDuplicate=true;render();void persist();}));
      wrapper.append(card);
      continue;
    }
    if(row.verified){
      card.append(node('p',[mgsTransferDate(row.date),money(signedCents(row)),row.ggkto,row.number,row.comment].join(' · ')));
      wrapper.append(card);
      continue;
    }
    const controls=node('div',undefined,'controls');
    const defs=[
      ['date','Buchungsdatum','date'],['amount','Betrag in €','number'],
      ['direction','Richtung',[['','Offen'],['in','Einnahme (+)'],['out','Ausgabe (−)']]],
      ['payment','Konto',[['Kasse','Kasse 1000'],['Bank','Bank 1200']]],
      ['ggkto','Gegenkonto','text'],['number','Beleg / Z-Bon','text'],['comment','Buchungstext','text']
    ];
    for(const [key,label,type] of defs){
      const group=node('label',label,key==='comment'?'comment':undefined);
      const input=node(Array.isArray(type)?'select':'input');
      if(Array.isArray(type)) for(const [value,name] of type) {
        const option=node('option',name);
        option.value=value;input.append(option);
      } else {
        input.type=type;
        if(type==='number'){input.min='0.01';input.step='0.01';}
        if(key==='ggkto') input.inputMode='numeric';
      }
      input.value=source[key]??'';
      input.addEventListener('input',()=>{
        source[key]=input.value;
        source.autoChecked=false;
        if(key==='ggkto') source.accountEdited=true;
        updateSummary();
      });
      input.addEventListener('change',()=>{
        if(!source.ggkto&&signedCents(source)!==null&&!source.noDefaultAccount){
          source.ggkto=mgsTransferAccount(source.comment,state.company,source.payment,source.direction,mgsCustomer.transferRules);
          controls.querySelector('[data-account]').value=source.ggkto;
        }
        balanceInputs(updateSummary());void persist();
      });
      if(key==='ggkto') input.dataset.account='1';
      group.append(input);controls.append(group);
    }
    card.append(controls);
    if(row.reviewReason) card.append(node('p',row.reviewReason));
    if(row.date&&!row.date.startsWith(state.period+'-')) card.append(node('p','Buchungsdatum liegt außerhalb des gewählten Buchungsmonats.'));
    if(candidate) card.append(node('p','Mögliche Doppelbuchung mit Bankbewegung vom '+mgsTransferDate(candidate.date)+'. Beleg und Zahlungsweg abgleichen.'));
    const actions=node('div',undefined,'actions');
    if(row.reviewReason) actions.append(button('Mit Original abgeglichen',()=>{
      if(!mgsTransferComplete({...source,reviewReason:''})){
        $('exportStatus').textContent='Bitte Datum, Betrag, Richtung, Gegenkonto und Buchungstext ergänzen.';
        return;
      }
      source.reviewReason='';source.confirmed=true;render();void persist();
    }));
    actions.append(button('Aufteilen',()=>{
      const amount=signedCents(source);
      if(!amount){$('exportStatus').textContent='Für eine Aufteilung zuerst den Originalbetrag eintragen.';return;}
      if(!source.splitKey){source.splitKey=makesId();source.splitExpected=amount;}
      const rows=row.record.rows;
      source.autoChecked=false;
      rows.splice(rows.indexOf(source)+1,0,{...source,id:makesId(),amount:'',reviewReason:'',confirmed:true});
      render();void persist();
    }));
    actions.append(button(candidate?'Doppelte Barausgabe ausnehmen':'Nur als Nachweis',()=>{
      if(!confirm('Diese Zeile aus dem Buchungsstapel ausnehmen? Die Originaldatei bleibt gespeichert.')) return;
      source.ignored=true;render();void persist();
    }));
    card.append(actions);wrapper.append(card);
  }
  if(!wrapper.children.length) wrapper.append(node('p','Keine Buchungen in dieser Ansicht.','muted'));
}

function render() {
  const data=updateSummary();
  $('exportPanel').hidden=!hasExport();
  $('checksPanel').hidden=!hasExport();
  $('rowsPanel').hidden=!hasSort();
  $('privateFiles').hidden=!hasExport();
  for(const id of ['company','period','plan','kind','camera','files','datev','rules','reference']) $(id).disabled=processing;
  $('sourceStatus').textContent=mgsCustomer.transferRules.length+' Regelprofil(e) · '+(state.history[clientKey()]||[]).length+' Referenzbuchungen';
  const docs=$('documents');docs.replaceChildren();
  for(const file of data.files){
    const item=node('li'), info=node('span');
    info.append(linkTo(file,null,file.name),node('span',' · '+file.kind+(file.audit?.verified?' · geprüft':'')+(file.read?'':' · abgelegt'),'muted'));
    if(file.error) info.append(node('div',file.error,'muted'));
    item.append(info);
    const actions=node('div',undefined,'actions');
    if(!file.read&&hasSort()) actions.append(button('Auslesen',()=>void ingest([file.blob],file.kind,file)));
    actions.append(button('Entfernen',()=>{
      if(!confirm('Diesen Beleg und die zugehörigen Buchungen aus diesem Arbeitsbereich entfernen?')) return;
      state.files=state.files.filter(f=>f.id!==file.id);
      if(cacheUrls.has(file.id)) URL.revokeObjectURL(cacheUrls.get(file.id));
      cacheUrls.delete(file.id);
      render();void persist();
    }));
    for(const control of actions.children) control.disabled=processing;
    item.append(actions);docs.append(item);
  }
  balanceInputs(data);
  if(hasSort()) renderRows(data);
}

async function loadFile(file,record) {
  const {kind,period}=record;
  if (/gepr(?:ue|ü)ft\.pdf$/i.test(file.name)){
    const batch=await mgsReadVerifiedCashPdf(file);
    if(normalize(batch.company)!==clientKey()||batch.period!==period) throw Error('Geprüftes PDF gehört zu '+batch.company+', '+batch.period+'.');
    record.kind='Kasse';record.audit={opening:batch.opening,closing:batch.closing,verified:true};
    return batch.rows.map(row=>({...row,id:makesId(),verified:true,confirmed:true,
      page:Number(row.source.match(/\d+/)?.[0]),recordId:record.id}));
  }
  const hint=mgsBatchHints(file.name);
  const known=Object.values(state.rules).flat().find(profile=>profile.aliases.some(alias=>
    (' '+normalize(hint.name)+' ').includes(' '+normalize(alias)+' ')));
  if(known&&!known.aliases.some(alias=>normalize(alias)===clientKey()))
    throw Error('Dateiname verweist auf „'+known.aliases[0]+'“. Bitte den Mandanten prüfen.');
  if(hint.year&&hint.month&&hint.year+'-'+hint.month!==period)
    throw Error('Dateiname verweist auf '+hint.year+'-'+hint.month+'. Bitte den Buchungsmonat prüfen.');
  const progress=$('progress');
  const report=(n,total)=>{
    progress.max=total;progress.value=n;
    $('uploadStatus').textContent=file.name+' · Seite '+n+' von '+total;
  };
  let pages;
  if(/\.pdf$/i.test(file.name)) pages=await pdfPages(file,report,true);
  else {
    report(1,1);
    pages=[{text:await mgsOCRImage(file,0,'6'),checkText:await mgsOCRImage(file,0,'11'),ocr:true,number:1,tall:false}];
  }
  let rows;
  if(kind==='Bank'){
    const statements=statementPages(pages);
    const statementNumbers=new Set(statements.map(page=>page.number));
    const evidence=bankEvidenceRows(pages.filter(page=>!statementNumbers.has(page.number)),state.company,mgsCustomer.transferRules);
    if(!statements.length){
      record.audit=null;
      record.error='Bankbelege erkannt. Für Buchungsdatum und Zahlung bitte den Kontoauszug ergänzen.';
      return evidence.map(row=>({...row,id:makesId(),recordId:record.id}));
    }
    const parsed=parseStatement(statements,period,state.company);
    rows=parsed.rows;
    record.audit={opening:parsed.opening,closing:parsed.closing};
    if(parsed.balanceIssues.length) record.error=parsed.balanceIssues.join(' ');
    automaticallyCheckBank(statements,parsed,period,state.company);
    if(rows.length) rows.push(...evidence);
  } else {
    rows=pages.flatMap(page=>cashRows(page,file,period,state.company));
    if(/\bMETAXA\b/.test(clientKey())) rows=metaxaGroups(rows);
    if(/\b(?:FAHRHAUS|FAEHRHAUS)\b/.test(clientKey())){
      const audit=automaticallyCheckCash(pages,rows,period,state.company);
      if(audit) record.audit=audit;
    }else if(!/\bMETAXA\b/.test(clientKey())){
      automaticallyCheckReceipts(pages,rows,file,period,state.company);
    }
  }
  if(!rows.length&&kind==='Bank') {
    record.error='Keine Bankbewegungen sicher erkannt. Bitte den Auszug im Original prüfen.';
    rows=[{date:'',amount:'',direction:'',payment:kind,reviewReason:record.error,page:1,comment:''}];
  }
  const history=state.history[clientKey()]||[];
  return accountRows(rows,state.company,mgsCustomer.transferRules,history).map(row=>({...row,id:makesId(),
    splitKey:row.splitKey?record.id+'-'+row.page+'-'+row.splitKey:undefined,source:row.source||('Seite '+row.page),
    recordId:record.id}));
}

async function ingest(files,kind,existing=null) {
  if(!files.length||processing||!contextReady()) return;
  processing=true;render();
  const status=$('uploadStatus'),progress=$('progress');
  progress.hidden=!hasSort();
  let added=0, failures=0;
  try {
    for(const file of files) {
      if(!/\.pdf$/i.test(file.name)&&!file.type.startsWith('image/')){failures++;continue;}
      if(!file.size||file.size>80*1024*1024){failures++;continue;}
      const checksum=globalThis.crypto?.subtle ? Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await file.arrayBuffer())),b=>b.toString(16).padStart(2,'0')).join(''):'';
      if(!existing&&checksum&&state.files.some(f=>f.client===clientKey()&&f.hash===checksum)){failures++;continue;}
      const record=existing||{id:makesId(),client:clientKey(),period:state.period,workspace:workspaceKey(),kind,hash:checksum,name:file.name,blob:file,rows:[],read:false};
      record.error='';
      if(hasSort()){
        try {record.rows=await loadFile(file,record);record.read=true;}
        catch(error){record.error=error.message||'Datei konnte nicht ausgelesen werden.';failures++;}
      }
      if(!existing) state.files.push(record);
      added++;
      await persist();
    }
  } catch(error) {
    failures++;
    status.textContent=error.message;
  } finally {
    processing=false;progress.hidden=true;render();
    status.textContent=added+' Datei(en) bearbeitet.'+(failures?' '+failures+' Datei(en) mit Hinweis, doppelt oder nicht lesbar.':'');
  }
}

function exportDatev() {
  const status=$('exportStatus');
  if(!hasExport()||processing||!contextReady()) return;
  const data=activeData();
  try {
    if(data.files.some(f=>!f.read)) throw Error('Bitte die noch abgelegten Dateien auslesen oder aus dieser Auswahl entfernen.');
    const issue=data.files.find(f=>f.error&&f.audit?.opening!=null&&f.audit?.closing!=null);
    if(issue) throw Error(issue.name+': '+issue.error);
    if(data.pending.length) {
      $('filter').value='review';renderRows(data);
      $('rowsPanel').scrollIntoView({block:'start'});
      throw Error(data.pending.length+' Buchung(en) benötigen Angaben oder einen Abgleich mit dem Original.');
    }
    if(!data.exportRows.length){
      if(data.records.some(row=>row.kind==='evidence')) throw Error('Bankbelege liegen vor. Bitte den zugehörigen Kontoauszug hinzufügen.');
      throw Error('Für diesen Mandanten und Buchungsmonat sind keine ausgabefähigen Buchungen vorhanden.');
    }
    const splits=splitMismatches(data.exportRows);
    if(splits.length) throw Error(splits[0].source+': Die Teilbeträge ergeben zusammen nicht den Originalbetrag.');
    const workspaceBalances=state.balances[workspaceKey()]||{};
    const checked=[];
    for(const kind of ['Kasse','Bank']){
      const files=data.files.filter(f=>f.kind===kind);
      for(const file of files.filter(f=>f.audit?.opening!=null&&f.audit?.closing!=null)){
        const before=data.exportRows.filter(r=>r.recordId===file.id);
        const difference=balanceCheck(file.audit.opening,file.audit.closing,totals(before)[kind]);
        if(difference!==0) throw Error(file.name+': Der Saldo des Originals weicht um '+money(difference)+' ab.');
      }
      if(!data.exportRows.some(r=>r.payment===kind)) continue;
      const typed=workspaceBalances[kind]||{}, found=files.filter(f=>f.audit);
      const original=found.length===1?found[0].audit:{};
      const opening=balanceValue(typed,'opening',original),closing=balanceValue(typed,'closing',original);
      const difference=balanceCheck(opening,closing,data.sums[kind]);
      if(difference!==null&&difference!==0) throw Error(kind+': Anfangsbestand und Buchungen weichen um '+money(difference)+' vom Endbestand ab.');
      if(difference===null&&(kind==='Bank'||opening!==null||closing!==null)&&
          !(found.length===files.length&&found.length>1&&found.every(f=>f.audit.opening!==null&&f.audit.closing!==null))){
        throw Error(kind+': Bitte die belegten Anfangs- und Endbestände ergänzen.');
      }
      if(difference===0) checked.push(kind);
      else if(kind==='Bank'&&found.length>1) checked.push('Bankauszüge');
    }
    const output=[...data.exportRows];
    if(!/\bMETAXA\b/.test(clientKey())&&!output.every(row=>row.verified)) output.sort((a,b)=>a.date.localeCompare(b.date));
    const result=mgsMakeTransfer(output,state.company,state.period.slice(0,4));
    if(result.count!==output.length||result.cash!==data.sums.Kasse||result.bank!==data.sums.Bank)
      throw Error('Buchungsanzahl oder Summen stimmen nach der Ausgabeprüfung nicht überein.');
    const blob=new Blob([result.bytes],{type:'text/csv;charset=windows-1252'});
    const url=URL.createObjectURL(blob);
    const a=node('a');a.href=url;a.download='TRANSFER.CSV';document.body.append(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),30_000);
    const fallback=output.filter(row=>row.ggkto==='1792').length;
    status.textContent=result.count+' Buchung(en) exportiert.'+(checked.length?' Saldo geprüft für '+checked.join(' und ')+'.':'')+
      (data.sums.Kasse&& !checked.includes('Kasse')?' Kassenbestand offen.':'')+(fallback?' '+fallback+' auf 1792.':'');
  } catch(error){status.textContent=error.message;}
}

async function openCamera() {
  if(processing||!contextReady()) return;
  if(!navigator.mediaDevices?.getUserMedia){
    $('uploadStatus').textContent='Die Kamera benötigt eine HTTPS-Seite oder localhost.';return;
  }
  try {
    stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}},audio:false});
    photos=[];$('preview').srcObject=stream;
    $('cameraDialog').showModal();
    $('cameraStatus').textContent='0 Fotos';
    $('usePhotos').disabled=true;
  } catch(error) { $('uploadStatus').textContent='Kamerazugriff konnte nicht gestartet werden. '+error.message; }
}
function stopCamera() {
  stream?.getTracks().forEach(track=>track.stop());
  stream=null;$('preview').srcObject=null;photos=[];
}
$('cameraDialog').addEventListener('close',stopCamera);
$('closeCamera').addEventListener('click',()=>$('cameraDialog').close());
$('camera').addEventListener('click',openCamera);
$('shot').addEventListener('click',async()=>{
  const video=$('preview');
  if(!stream||snapshotBusy||!video.videoWidth) return;
  snapshotBusy=true;
  try {
    const canvas=node('canvas');canvas.width=video.videoWidth;canvas.height=video.videoHeight;
    canvas.getContext('2d').drawImage(video,0,0);
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.92));
    if(!blob||!stream) return;
    photos.push(new File([blob],'Beleg-'+makesId()+'.jpg',{type:'image/jpeg'}));
    $('cameraStatus').textContent=photos.length+' Foto'+(photos.length===1?'':'s');
    $('usePhotos').disabled=false;
    if(!hasSort()) {const selected=[...photos];$('cameraDialog').close();void ingest(selected,$('kind').value);}
  } finally {snapshotBusy=false;}
});
$('usePhotos').addEventListener('click',()=>{
  const selected=[...photos];$('cameraDialog').close();void ingest(selected,$('kind').value);
});

$('files').addEventListener('change',event=>{
  const files=[...event.target.files];event.target.value='';
  void ingest(files,$('kind').value);
});
$('filter').addEventListener('change',()=>renderRows(activeData()));
$('datev').addEventListener('click',exportDatev);
for(const key of ['company','period','plan']) $(key).addEventListener('change',()=>{
  state[key]=$(key).value.trim();
  $('exportStatus').textContent='Lädt die geprüfte TRANSFER.CSV herunter.';
  $('uploadStatus').textContent='';
  syncProfile();render();void persist();
});

$('rules').addEventListener('change',async event=>{
  const file=event.target.files[0];event.target.value='';
  if(!file||!contextReady()||processing) return;
  const status=$('sourceStatus');
  try {
    const data=JSON.parse(await file.text());
    if(!Array.isArray(data.clients)||data.clients.some(c=>!Array.isArray(c.aliases)||!Array.isArray(c.rules)||
      c.rules.some(r=>!mgsValidGgkto(r.account)||!Array.isArray(r.terms)||!r.terms.length)))
      throw Error('Ungültige Kontierungsdatei.');
    const relevant=data.clients.filter(c=>c.aliases.some(alias=>normalize(alias)===clientKey()));
    if(!relevant.length) throw Error('In der Datei ist kein Profil für diesen Mandanten enthalten.');
    state.rules[clientKey()]=relevant;
    syncProfile();
    for(const f of currentFiles()) f.rows=accountRows(f.rows,state.company,relevant,state.history[clientKey()]||[]);
    await persist();render();
  } catch(error){status.textContent=error.message;}
});

$('reference').addEventListener('change',async event=>{
  const files=[...event.target.files];event.target.value='';
  if(!files.length||!contextReady()||processing) return;
  const status=$('sourceStatus');
  try {
    const rows=[];
    for(const f of files) rows.push(...readMms(new Uint8Array(await f.arrayBuffer()),state.company));
    const old=state.history[clientKey()]||[];
    state.history[clientKey()]=[...new Map([...old,...rows].map(r=>[JSON.stringify(r),r])).values()];
    for(const f of currentFiles()) f.rows=accountRows(f.rows,state.company,mgsCustomer.transferRules,state.history[clientKey()]);
    await persist();render();
  } catch(error){status.textContent=error.message;}
});

(async()=>{
  try {
    db=await openStorage();
    const saved=await storage('readonly');
    if(saved) Object.assign(state,saved);
  } catch {
    db=null;notice.hidden=false;notice.textContent='Lokale Speicherung ist in diesem Browser nicht verfügbar.';
  }
  syncProfile();render();
})();
