/** lilbulle POS V12.7.0 | Scoped booth reads | Auto LINE per sale | Barcode removed.
 * Replace this extension in the SAME Apps Script project. API schema remains 11.4.1. */
var LB_APP_VERSION='12.7.0';
var LB_LEDGER='LilbullePOS_V11';
function lbDay_(){return Utilities.formatDate(new Date(),'Asia/Bangkok','yyyy-MM-dd');}
// Sheets may automatically parse yyyy-MM-dd cells as native Date values.
function lbNormalizeDay_(value){
 if(value instanceof Date)return Utilities.formatDate(value,'Asia/Bangkok','yyyy-MM-dd');
 return String(value||'').trim();
}
function lbSetup_(){var ss=posSetup_();posGetSheet_(ss,LB_LEDGER,['ID','RequestID','Type','IssueNo','Day','At','Staff','PayloadJSON','Notify','NotifyError']);return ss;}
// V12.4: exact-key lookup on one indexed column; only matching row payloads cross the Sheets API.
// TextFinder still searches that column server-side; Sheets is not a database index.
function lbRowsFor_(sh,column,value,width){
 if(!sh||!value||sh.getLastRow()<2)return [];
 var matches=sh.getRange(2,column,sh.getLastRow()-1,1).createTextFinder(String(value)).matchEntireCell(true).matchCase(true).useRegularExpression(false).findAll();
 var numbers=matches.map(function(r){return r.getRow();}).sort(function(a,b){return a-b;}),rows=[];
 for(var i=0;i<numbers.length;){var start=numbers[i],end=start;i++;while(i<numbers.length&&numbers[i]===end+1){end=numbers[i++];}rows=rows.concat(sh.getRange(start,1,end-start+1,width).getValues());}
 return rows;
}
function lbEventRow_(r){return {id:String(r[0]),requestId:String(r[1]),type:String(r[2]),issue:String(r[3]),day:lbNormalizeDay_(r[4]),at:r[5] instanceof Date?r[5].toISOString():String(r[5]),staff:String(r[6]),data:JSON.parse(r[7]),notify:String(r[8]),error:String(r[9]||'')};}
function lbEvents_(issue){var sh=lbSetup_().getSheetByName(LB_LEDGER);return (issue===undefined?posRows_(sh):lbRowsFor_(sh,4,String(issue),10)).map(lbEventRow_);}
function lbRequestEvent_(requestId){var rows=lbRowsFor_(lbSetup_().getSheetByName(LB_LEDGER),2,requestId,10);return rows.length?lbEventRow_(rows[0]):null;}
function lbBooths_(){
 var sh=lbSetup_().getSheetByName('EventIssue'),result={};if(!sh||sh.getLastRow()<2)return [];
 var n=sh.getLastRow()-1,labels=sh.getRange(2,2,n,2).getDisplayValues(),statuses=sh.getRange(2,8,n,2).getDisplayValues();
 labels.forEach(function(r,i){if(r[0]&&statuses[i][0]!=='ปิดแล้ว')result[r[0]]={id:r[0],name:r[1],location:statuses[i][1]};});
 return Object.keys(result).map(function(k){return result[k];}).reverse();
}
/** V12.6.1 - Central Stock lots (qty>0) for products already in this booth; drives the restock EXP dropdown so staff can only pick real lots. */
function lbCentralRestockLots_(state){
 var allowed={};state.lots.forEach(function(l){allowed[l.sku]=true;});
 var fullToSku={};Object.keys(allowed).forEach(function(sku){var info=getProductInfo(sku);if(info&&info.full)fullToSku[info.full]=sku;});
 var stockSheet=SpreadsheetApp.openById(SS_ID).getSheetByName('Stock');if(!stockSheet)return [];
 return getStockRows(stockSheet).filter(function(r){return r.qty>0&&fullToSku[r.full];}).map(function(r){return {sku:fullToSku[r.full],exp:formatExpForSheet_(r.exp),qty:r.qty};});
}
function lbBoothCatalog_(state){
 var allowed={};state.lots.forEach(function(l){allowed[l.sku]=true;});
 return lbCatalog_().filter(function(p){return !!allowed[p.sku];});
}
function lbScopedImages_(p){
 var issue=posText_(p.issueNo,100);if(!issue)throw Error('เลือกบูธก่อนโหลดรูป');
 var state=lbState_(issue,lbEvents_(issue)),catalog=lbBoothCatalog_(state),wanted=Array.isArray(p.skus)?p.skus.slice(0,20):[];
 return catalog.filter(function(x){return wanted.indexOf(x.sku)>=0;}).map(function(x){return {sku:x.sku,imageVersion:x.imageVersion,image:lbProductImage_(x.imageSource,x.sku)};});
}
function lbQty_(n,zero){if(n===''||n===null||n===undefined||!Number.isInteger(Number(n))||Number(n)<(zero?0:1)||Number(n)>100000)throw Error('กรอกจำนวนเต็มที่ถูกต้อง');return Number(n);}
function lbKey_(sku,exp){return sku+'|'+normalizeExpKey(exp);}
function lbSku_(full){var found='';Object.keys(ITEMS_MAP).forEach(function(k){if(normalizeData(ITEMS_MAP[k].full)===normalizeData(full))found=ITEMS_MAP[k].kw;});if(!found)throw Error('สินค้าในใบเบิกยังไม่จับคู่ SKU: '+full);return found;}
function lbCatalog_(){return posRows_(lbSetup_().getSheetByName(POS_SHEETS_.products)).filter(function(r){return String(r[4]).toUpperCase()!=='NO';}).map(function(r){var source=String(r[3]||'');return {sku:String(r[0]),name:String(r[1]),price:Number(r[2])||0,imageSource:source,image:'',imageVersion:source||('original-v1-'+String(r[0]))};});}
function lbState_(issue,events){
 var ss=lbSetup_(),selected=lbRowsFor_(ss.getSheetByName('EventIssue'),2,issue,9);
 if(!selected.length)throw Error('ไม่พบใบเบิกบูธ');
 var es=(events||lbEvents_(issue)).filter(function(e){return e.issue===issue;}),lots={},voids={};
 function makeLot(sku,exp){var key=lbKey_(sku,exp);if(!lots[key])lots[key]={key:key,sku:sku,exp:formatExpForSheet_(exp),issued:0,returned:0,sold:0,out:0,pending:0,remaining:0};return lots[key];}
 var receives=es.filter(function(e){return e.type==='RECEIVE';});
 // After the initial physical booth count, freeze POS opening balance. Subsequent EventIssue changes
 // are ONLY warehouse records and must not be counted again in POS when staff registers restock.
 if(receives.length && Array.isArray(receives[0].data.counts)){
   receives[0].data.counts.forEach(function(x){var parts=String(x.key||'').split('|'),sku=parts[0],exp=parts.slice(1).join('|');if(!sku||!exp)throw Error('ข้อมูลล็อตตรวจรับเดิมไม่ครบ');var original=selected.filter(function(r){return lbKey_(lbSku_(r[3]),r[4])===x.key;})[0];makeLot(sku,original?original[4]:exp).issued+=Number(x.actual)||0;});
 }else{
   selected.forEach(function(r){makeLot(lbSku_(r[3]),r[4]).issued+=Number(r[5])||0;});
 }
 var receivedRestocks={};es.filter(function(e){return e.type==='RESTOCK_RECEIVE';}).forEach(function(e){receivedRestocks[e.data.transferId]=true;});
 var transfers=es.filter(function(e){return e.type==='RESTOCK';});
 transfers.forEach(function(e){(e.data.lines||[]).forEach(function(l){var lot=makeLot(l.sku,l.exp),qty=Number(l.qty)||0;if(receivedRestocks[e.id])lot.issued+=qty;else lot.pending+=qty;});});
 // Warehouse physical return is shown only for audit; it never reads or changes POS sales totals.
 var ret=ss.getSheetByName('EventReturn');if(ret)lbRowsFor_(ret,3,issue,9).forEach(function(r){if(String(r[2])!==issue)return;var key=lbKey_(lbSku_(r[4]),r[5]);if(lots[key])lots[key].returned+=Number(r[6])||0;});
 es.filter(function(e){return e.type==='VOID';}).forEach(function(e){voids[e.data.billId]=true;});
 var sales=es.filter(function(e){return e.type==='SALE'&&!voids[e.id];});
 sales.forEach(function(e){(e.data.lines||[]).forEach(function(l){var lot=makeLot(l.sku,l.exp);lot.sold+=Number(l.qty)||0;});});
 es.filter(function(e){return e.type==='OUT';}).forEach(function(e){(e.data.lines||[]).forEach(function(l){makeLot(l.sku,l.exp).out+=Number(l.qty)||0;});});
 Object.keys(lots).forEach(function(k){var l=lots[k];l.remaining=l.issued-l.returned-l.sold-l.out;});
 return {id:issue,name:String(selected[0][2]),location:String(selected[0][8]||''),closed:selected.some(function(r){return String(r[7])==='ปิดแล้ว';}),received:receives.length>0,pendingRestocks:transfers.filter(function(e){return !receivedRestocks[e.id];}),movements:es.filter(function(e){return e.type==='OUT'||e.type==='RESTOCK'||e.type==='RESTOCK_RECEIVE';}),lots:Object.keys(lots).map(function(k){return lots[k];}),sales:sales,events:es,day:lbDay_(),dayClosed:es.some(function(e){return e.type==='CLOSE'&&e.day===lbDay_();})};
}
function lbSoldLot_(issue,sku,exp){var events=lbEvents_(issue),voids={},qty=0;events.filter(function(e){return e.type==='VOID';}).forEach(function(e){voids[e.data.billId]=true;});events.filter(function(e){return e.type==='SALE'&&!voids[e.id];}).forEach(function(e){e.data.lines.forEach(function(l){if(l.sku===sku&&normalizeExpKey(l.exp)===normalizeExpKey(exp))qty+=l.qty;});});return qty;}
function lbSummary_(state,day){var list=state.sales.filter(function(e){return e.day===day;}),money={CASH:0,TRANSFER:0,CARD:0,OTHER:0},products={};list.forEach(function(e){money[e.data.payment]+=e.data.total;e.data.lines.forEach(function(l){if(!products[l.sku])products[l.sku]={sku:l.sku,name:l.name,qty:0,total:0};products[l.sku].qty+=l.qty;products[l.sku].total+=l.qty*l.price;});});Object.keys(money).forEach(function(k){money[k]=Math.round(money[k]*100)/100;});return {day:day,bills:list.length,money:money,total:Math.round(Object.keys(money).reduce(function(a,k){return a+money[k];},0)*100)/100,products:Object.keys(products).map(function(k){return products[k];}),movements:lbMovementSummary_(state,day),sales:list};}
function lbSnapshot_(issue,options){
 if(!options||options.boothScoped!==true)return lbLegacySnapshot_(issue);
 options=options||{};issue=posText_(issue,100);
 var booths=!issue||options.includeBooths===true?lbBooths_():[];
 if(!issue)return {version:'11.4.1',appVersion:LB_APP_VERSION,notificationPolicy:'MANUAL_SUMMARY',scoped:true,saleContract:2,products:[],booths:booths,state:null,summary:null,warehouse:[],pendingNotifications:0};
 var events=lbEvents_(issue),state=lbState_(issue,events),summary=lbSummary_(state,lbDay_());
 state.lineSummaries=events.filter(function(e){return e.type==='SUMMARY';}).map(function(e){return {id:e.id,day:e.day,notify:e.notify,notifyError:e.error};});
 state.closes=events.filter(function(e){return e.type==='CLOSE';}).map(function(e){delete e.data.notificationText;return {id:e.id,day:e.day,staff:e.staff,data:e.data,notify:e.notify,notifyError:e.error};});
 delete state.events;summary.sales=summary.sales.slice(-20);summary.sales.forEach(function(e){delete e.data.notificationText;});state.sales=[];
 return {version:'11.4.1',appVersion:LB_APP_VERSION,notificationPolicy:'MANUAL_SUMMARY',scoped:true,saleContract:2,issueNo:issue,bundlePrices:lbBundlePrices_(),promotions:lbBoothPromotions_(issue),warehouse:lbCentralRestockLots_(state),products:lbBoothCatalog_(state),booths:booths,state:state,summary:summary,historyLimit:20,pendingNotifications:events.filter(function(e){return lbShouldNotify_(e)&&e.notify.indexOf('PENDING')===0;}).length};
}
function lbAppend_(type,p,data){if(['SALE','VOID'].indexOf(type)>=0)data.notificationPolicy='MANUAL_SUMMARY';var json=JSON.stringify(data);if(json.length>44000)throw Error('ข้อมูลรายการยาวเกินกำหนด');var sh=lbSetup_().getSheetByName(LB_LEDGER),id=type+'-'+Utilities.getUuid();if(type==='SUMMARY'){var next=sh.getLastRow()+1;if(next>sh.getMaxRows())sh.insertRowsAfter(sh.getMaxRows(),1);sh.getRange(next,3).clearDataValidations();}sh.appendRow([id,p.requestId,type,p.issueNo||'',lbDay_(),new Date(),(/^=/.test(p.staff)?"'"+p.staff:p.staff),json,type==='SUMMARY'?'PENDING':'NONE','']);SpreadsheetApp.flush();return {success:true,id:id,data:data};}
// Owner-approved policy: both authenticated POS roles have full operational access.
function lbRequireBoss_(role){if(role!=='boss')throw Error('เฉพาะบอสเท่านั้นที่ทำรายการนี้ได้');}
/** Team may close a day with a variance only by writing a reason; every other override is boss-only. */
function lbRequireTeamOrBoss_(role){if(['boss','team'].indexOf(role)<0)throw Error('กรุณาเข้าสู่ระบบ');}
function lbMutate_(action,p,role){
 var lock=LockService.getScriptLock();lock.waitLock(25000);
 try{
  p.requestId=posText_(p.requestId,120);p.staff=posText_(p.staff,80);p.issueNo=posText_(p.issueNo,100);
  if(!/^[A-Za-z0-9_-]{1,120}$/.test(p.requestId)||!p.staff)throw Error('กรอกพนักงานและรหัสคำขอ');
  var all=[],old=lbRequestEvent_(p.requestId);
  if(old){if(old.issue!==String(p.issueNo||'')||old.type!==({receive:'RECEIVE',sale:'SALE',void:'VOID',closeDay:'CLOSE'})[action])throw Error('รหัสคำขอซ้ำกับรายการอื่น');var dupLine=old.type==='SALE'?lbSaleLineInfo_(old.id,p.issueNo):null;if(dupLine)return {success:true,id:old.id,duplicate:true,data:old.data,notificationStatus:dupLine.status,notificationPending:dupLine.status!=='SENT',notificationError:dupLine.error};return {success:true,id:old.id,duplicate:true,data:old.data,notificationStatus:lbShouldNotify_(old)?old.notify:'MANUAL',notificationPending:lbShouldNotify_(old)&&old.notify.indexOf('PENDING')===0,notificationError:lbShouldNotify_(old)?old.error:''};}
  var s=lbState_(p.issueNo,all=lbEvents_(p.issueNo));if(s.closed)throw Error('ใบเบิกนี้ปิดงานแล้ว');
  var result;
  if(action==='receive'){
   if(s.received)throw Error('ตรวจรับบูธนี้แล้ว');
   // Existing POS sales cannot be inferred or silently migrated.
   var legacySS=lbSetup_(),legacyBooths=lbRowsFor_(legacySS.getSheetByName(POS_SHEETS_.booths),8,p.issueNo,9).map(function(b){return String(b[0]);});
   if(legacyBooths.some(function(id){return lbRowsFor_(legacySS.getSheetByName(POS_SHEETS_.bills),3,id,9).some(function(b){return String(b[8])==='PAID';});}))throw Error('ใบเบิกนี้มีบิล POS รุ่นเก่า ต้องตรวจย้ายยอดก่อนใช้งาน');
   if(!Array.isArray(p.counts)||p.counts.length!==s.lots.length)throw Error('ตรวจนับให้ครบทุกล็อต');
   var seen={};p.counts.forEach(function(x){var l=s.lots.filter(function(l){return l.key===x.key;})[0];if(!l||seen[x.key])throw Error('ล็อตไม่ถูกต้องหรือซ้ำ');seen[x.key]=true;if(lbQty_(x.actual,true)!==l.remaining){if(posText_(p.note,500).length<5)throw Error('ยอดตรวจรับต่างจากใบเบิก โปรดระบุเหตุผลอย่างน้อย 5 ตัวอักษร');}});
   result=lbAppend_('RECEIVE',p,{counts:p.counts,note:posText_(p.note,500)});
  }else{
   if(!s.received)throw Error('ตรวจรับสินค้าก่อนเปิดขาย');
   if(s.dayClosed)throw Error('ปิดยอดวันนี้แล้ว เริ่มขายได้ในวันถัดไป');
   if(action==='sale'){
    if(['CASH','TRANSFER','CARD','OTHER'].indexOf(p.payment)<0)throw Error('ช่องทางรับเงินไม่ถูกต้อง');
    var sale = lbSaleDetails_(p, s);
    if(p.photoId&&!all.some(function(e){return e.type==='PHOTO'&&e.id===p.photoId&&e.issue===p.issueNo&&e.data.kind==='receipt';}))throw Error('ไม่พบไฟล์แนบ');
    result=lbAppend_('SALE',p,sale);
    result.lineSale=lbAutoSaleLine_(p,result.id);
   }else if(action==='void'){
    lbRequireBoss_(role);var bill=s.sales.filter(function(e){return e.id===p.billId;})[0];if(!bill)throw Error('ไม่พบบิลที่ยกเลิกได้');if(bill.day!==lbDay_())throw Error('ยกเลิกได้เฉพาะบิลวันนี้ที่ยังไม่ปิดยอด');if(posText_(p.note,500).length<5)throw Error('ระบุเหตุผลอย่างน้อย 5 ตัวอักษร');result=lbAppend_('VOID',p,{billId:p.billId,note:posText_(p.note,500)});
   }else if(action==='closeDay'){
    var summary=lbSummary_(s,lbDay_()),money={},seenLots={},counts=p.counts;if(!Array.isArray(counts)||counts.length!==s.lots.length)throw Error('นับสินค้าคงเหลือครบทุกล็อต');
    var countResults=counts.map(function(x){var l=s.lots.filter(function(l){return l.key===x.key;})[0];if(!l||seenLots[x.key])throw Error('รายการนับซ้ำหรือไม่ถูกต้อง');seenLots[x.key]=true;return {key:l.key,sku:l.sku,exp:l.exp,expected:l.remaining,actual:lbQty_(x.actual,true)};});
    Object.keys(summary.money).forEach(function(k){if(!p.money||p.money[k]===''||p.money[k]===undefined)throw Error('กรอกเงินรับจริงทุกช่องทาง');money[k]=posMoney_(p.money[k]);});
    var mismatch=countResults.some(function(x){return x.expected!==x.actual;})||Object.keys(money).some(function(k){return money[k]!==summary.money[k];});
    if(mismatch){lbRequireTeamOrBoss_(role);if(posText_(p.note,500).length<5)throw Error('ยอดต่างกัน กรุณาระบุเหตุผลก่อนปิดยอด');}
    delete summary.sales;result=lbAppend_('CLOSE',p,{summary:summary,counts:countResults,actualMoney:money,mismatch:mismatch,note:posText_(p.note,500)});
   }else throw Error('คำสั่งไม่รองรับ');
  }
  // Sales committed in one append; delivery failure must never turn into another sale.
  if(result.lineSale){var ls=result.lineSale;delete result.lineSale;result.notificationStatus=ls.status;result.notificationPending=ls.status!=='SENT';result.notificationError=ls.error||'';}
  else{result.notificationStatus='MANUAL';result.notificationPending=false;}
  return result;
 }finally{lock.releaseLock();}
}
// V12.1.15: New marked bill notifications and daily close summaries.
// V12.1.15: old skipped or unmarked sale notifications are never reactivated.
function lbShouldNotify_(e){return !!e&&e.type==='SUMMARY'&&e.data&&(e.data.notificationPolicy==='MANUAL_SUMMARY'||e.data.notificationPolicy==='AUTO_SALE');}
// V12.7: every new booth sale goes to LINE automatically. The sale is already committed; a LINE failure leaves a PENDING summary for the manual retry button.
function lbSaleLineInfo_(billId,issue){var s=lbEvents_(issue).filter(function(e){return e.type==='SUMMARY'&&e.data&&e.data.billId===billId;}).slice(-1)[0];if(!s)return null;return {id:s.id,status:s.notify==='SENT'?'SENT':'PENDING',error:s.error||''};}
function lbAutoSaleLine_(p,billId){
 try{
  var events=lbEvents_(p.issueNo),bill=events.filter(function(e){return e.id===billId&&e.type==='SALE';})[0];
  if(!bill)return {status:'MANUAL',error:'ไม่พบบิลที่บันทึก'};
  var added=lbAppend_('SUMMARY',{requestId:'AUTO-'+billId,issueNo:p.issueNo,staff:posText_(p.staff,80)},{notificationPolicy:'AUTO_SALE',billId:billId,manualText:lbManualSaleText_(bill,events)});
  try{lbDeliver_(added.id);}catch(err){return {status:'PENDING',error:String(err.message||err).slice(0,300)};}
  var info=lbSaleLineInfo_(billId,p.issueNo);
  return {status:info&&info.status==='SENT'?'SENT':'PENDING',error:info?info.error:''};
 }catch(err){return {status:'MANUAL',error:String(err.message||err).slice(0,300)};}
}
function lbRowShouldNotify_(row){try{return lbShouldNotify_({type:String(row[2]),data:JSON.parse(String(row[7]))});}catch(ignore){return false;}}
function lbNotifyText_(event){
 if(event.type==='SUMMARY'&&lbShouldNotify_(event))return String(event.data.manualText||'');
 var state=lbState_(event.issue),head='บูธ '+String(state.name).slice(0,100)+' วันที่ '+event.day+'\n';
 if(event.type==='CLOSE')return lbDailyCloseText_(event,state.name);
 if(!lbShouldNotify_(event))return '';
 if(event.type==='VOID')return head+'ยกเลิกบิล '+event.data.billId+'\nผู้ทำรายการ '+event.staff+'\nเหตุผล '+String(event.data.note||'').slice(0,500)+'\nเลขรายการ '+event.id;
 var d=event.data,payNames={CASH:'เงินสด',TRANSFER:'โอนเงิน',CARD:'บัตร',OTHER:'อื่น ๆ'};
 return head+'บันทึกขายสำเร็จ\n'+d.lines.map(function(l,i){return (i+1)+'. '+l.name+' ×'+l.qty+' @'+Number(l.price).toFixed(2)+' = '+(l.qty*l.price).toFixed(2)+' บาท';}).join('\n')+'\nยอดบิล '+Number(d.total).toFixed(2)+' บาท · '+(payNames[d.payment]||d.payment)+'\nผู้ขาย '+event.staff+(d.note?'\nหมายเหตุ '+String(d.note).slice(0,500):'')+'\nยอดขายวันนี้ '+lbSummary_(state,event.day).total.toFixed(2)+' บาท\nเลขบิล '+event.id;
}
function lbDailyCloseText_(event,name){
 var d=event.data,sum=d.summary,names={balm:'Baby Rich Balm',lotion:'Organic Lotion',foam:'Baby Foam',mozzie:'Mozzie Guard',spray:'Sanitizer Spray'},balance={},payNames={CASH:'เงินสด',TRANSFER:'โอนเงิน',CARD:'บัตร',OTHER:'อื่น ๆ'};
 var money=function(n){return Number(n||0).toFixed(2);};
 var lines=['บูธ '+String(name).slice(0,100),'วันที่ '+event.day+' · สรุปปิดยอดรายวัน','ยอดขาย '+money(sum.total)+' บาท / '+sum.bills+' บิล'];
 (sum.products||[]).filter(function(p){return Number(p.qty)!==0||Number(p.total)!==0;}).forEach(function(p){names[p.sku]=String(p.name).slice(0,60);lines.push('• '+names[p.sku]+' ขาย '+p.qty+' ชิ้น = '+money(p.total)+' บาท');});
 Object.keys(payNames).filter(function(k){return Number(d.actualMoney[k]||0)!==0||Number(sum.money[k]||0)!==0;}).forEach(function(k){lines.push(payNames[k]+': รับจริง '+money(d.actualMoney[k])+' / ตามบิล '+money(sum.money[k]));});
 var moves=(sum.movements||[]).filter(function(m){return Number(m.qty)!==0;});if(moves.length){lines.push('แจก / เทสเตอร์ / ชำรุด');moves.forEach(function(m){lines.push('• '+lbKindName_(m.kind)+' '+String(m.name).slice(0,60)+' '+m.qty+' ชิ้น');});}
 (d.counts||[]).forEach(function(c){var sku=c.sku||String(c.key).split('|')[0];if(!balance[sku])balance[sku]={expected:0,actual:0};balance[sku].expected+=Number(c.expected);balance[sku].actual+=Number(c.actual);});
 lines.push('คงเหลือ: ตามระบบ / นับจริง');Object.keys(balance).forEach(function(sku){lines.push('• '+(names[sku]||sku)+' '+balance[sku].expected+' / '+balance[sku].actual+' ชิ้น');});
 if(d.mismatch)lines.push('⚠️ มีส่วนต่าง: '+String(d.note||'').slice(0,200));
 return lines.join('\n');
}
function lbDeliver_(id){
 var sh=lbSetup_().getSheetByName(LB_LEDGER),rows=posRows_(sh),idx=rows.findIndex(function(r){return String(r[0])===id;});
 if(idx<0||String(rows[idx][8]).indexOf('PENDING')!==0)return;
 // Only new marked bill notifications or CLOSE entries may be sent.
 var eventRows=lbRowsFor_(lbSetup_().getSheetByName(LB_LEDGER),1,id,10),e=eventRows.length?lbEventRow_(eventRows[0]):null;
 if(!lbShouldNotify_(e))return;
 try{
  // Persist immutable message before the first attempt: retries must use identical bodies.
  var payload=e.data,legacyAttempt=!!e.data.notificationText&&!e.data.textStaged;
  if(!payload.notificationText){payload.textStaged=true;payload.notificationText=lbNotifyText_(e)+lbReceiptLink_(e);var serialized=JSON.stringify(payload);if(serialized.length>49000){payload.notificationText='บูธ '+lbState_(e.issue).name+' วันที่ '+e.day+'\nรายการสะสมยาวมาก กรุณาดูรายการทั้งหมดในหน้า POS\nยอดขายสะสม '+lbSummary_(lbState_(e.issue),e.day).total.toFixed(2)+' บาท'+lbReceiptLink_(e);serialized=JSON.stringify(payload);}sh.getRange(idx+2,8).setValue(serialized);SpreadsheetApp.flush();}
  var msg=payload.notificationText,chunks=[];
  while(msg.length){var part=msg.slice(0,4200);chunks.push(part);msg=msg.slice(part.length);}
  var batchCount=Math.ceil(chunks.length/5),done=lbLineCompletedBatches_(payload,rows[idx][8],batchCount);
  // Fully accepted messages can be reconciled without another LINE request.
  var selected=done<batchCount?lbSelectLineBot_():null,group=selected&&selected.groupId,token=selected&&selected.token;
  for(var batch=done;batch<batchCount;batch++){
   var uuid=e.id.replace(/^[A-Z]+-/, ''),retryKey=uuid.slice(0,24)+('000000000000'+batch.toString(16)).slice(-12);
   // Record before network I/O. A crash/timeout must be treated as uncertain.
   var prior=payload.lineAttempt;
   lbGuardLineAttempt_(prior,selected,batch,rows[idx][9],legacyAttempt&&!prior);
   var same=prior&&prior.batch===batch&&prior.botId===selected.botId&&prior.groupId===group;
   payload.lineAttempt={botId:selected.botId,basicId:selected.basicId,slot:selected.slot,groupId:group,batch:batch,firstAt:same?prior.firstAt:new Date().toISOString(),outcome:'UNCERTAIN'};
   sh.getRange(idx+2,8).setValue(JSON.stringify(payload));SpreadsheetApp.flush();
   var res=UrlFetchApp.fetch('https://api.line.me/v2/bot/message/push',{method:'post',contentType:'application/json',headers:{Authorization:'Bearer '+token,'X-Line-Retry-Key':retryKey},payload:JSON.stringify({to:group,messages:chunks.slice(batch*5,batch*5+5).map(function(t){return {type:'text',text:t};})}),muteHttpExceptions:true});
   var code=res.getResponseCode(),headers=typeof res.getAllHeaders==='function'?res.getAllHeaders():{},accepted409=code===409&&Object.keys(headers).some(function(k){return k.toLowerCase()==='x-line-accepted-request-id'&&!!headers[k];});
   if((code<200||code>=300)&&!accepted409){
    // Definite rejection allows a later bot change; 5xx and unverified 409 do not.
    payload.lineAttempt.outcome=(code>=400&&code<500&&code!==408&&code!==409&&!(same&&prior.outcome!=='REJECTED'))?'REJECTED':'UNCERTAIN';
    payload.lineAttempt.http=code;
    sh.getRange(idx+2,8).setValue(JSON.stringify(payload));SpreadsheetApp.flush();
    throw Error(lbLineError_(code,res.getContentText(),token));
   }
   payload.lineAttempt.outcome='ACCEPTED';payload.lineBatchesDone=batch+1;
   sh.getRange(idx+2,8).setValue(JSON.stringify(payload));SpreadsheetApp.flush();
   sh.getRange(idx+2,9).setValue('PENDING');SpreadsheetApp.flush();
  }
  sh.getRange(idx+2,9,1,2).setValues([['SENT','']]);
 }catch(err){sh.getRange(idx+2,10).setValue(String(err.message).slice(0,300));throw err;}
}
// V12.1.15: progress belongs in JSON; Notify remains compatible with sheet validation.
function lbLineCompletedBatches_(payload,status,batchCount){
 var done=Number(payload.lineBatchesDone||0),legacy=Number(String(status).split(':')[1]||0),a=payload.lineAttempt;
 if(!Number.isInteger(done)||done<0||done>batchCount)throw Error('ความคืบหน้าการส่งไม่ถูกต้อง กรุณาตรวจรายการ');
 if(Number.isInteger(legacy)&&legacy>=0&&legacy<=batchCount)done=Math.max(done,legacy);
 if(a&&a.outcome==='ACCEPTED'&&Number.isInteger(a.batch)&&a.batch>=0&&a.batch<batchCount)done=Math.max(done,a.batch+1);
 return done;
}
// Editor-run repair: only independently recorded acceptance; never sends LINE or modifies amounts.
function lbRepairAcceptedLineStatuses(){
 var lock=LockService.getScriptLock();lock.waitLock(25000);
 try{
  var sh=lbSetup_().getSheetByName(LB_LEDGER),rows=posRows_(sh),repaired=[];
  rows.forEach(function(row,i){
   if(['SUMMARY','SALE','VOID','CLOSE'].indexOf(String(row[2]))<0||String(row[8]).indexOf('PENDING')!==0)return;
   try{
    var p=JSON.parse(String(row[7]));if(!p.notificationText)return;
    var batches=Math.ceil(Math.ceil(p.notificationText.length/4200)/5);
    if(batches>0&&lbLineCompletedBatches_(p,row[8],batches)===batches){sh.getRange(i+2,9,1,2).setValues([['SENT','']]);repaired.push(String(row[0]));}
   }catch(ignore){} // uncertain rows stay pending for review, never guessed as sent
  });
  SpreadsheetApp.flush();var result={repaired:repaired.length,ids:repaired};Logger.log(JSON.stringify(result));return result;
 }finally{lock.releaseLock();}
}
// Fail closed when switching channels could duplicate a previously accepted request.
function lbGuardLineAttempt_(prior,selected,batch,legacyError,legacyAttempt){
 if(!prior){
  if(legacyAttempt&&!/LINE HTTP 4(?!08|09)\d\d\b/.test(String(legacyError||'')))throw Error('พักการแจ้ง: ข้อความจากรุ่นเดิมอาจส่งแล้ว กรุณาตรวจในกลุ่มก่อน ไม่ต้องลงบิลซ้ำ');
  return;
 }
 if(prior.batch!==batch)return; // previous batch was committed; never replay it
 if(prior.outcome==='REJECTED')return;
 var age=Date.now()-Date.parse(prior.firstAt);
 if(prior.botId!==selected.botId||prior.groupId!==selected.groupId)throw Error('พักการแจ้ง: บอตหรือกลุ่มเปลี่ยน แต่ยังยืนยันผลส่งครั้งก่อนไม่ได้ กรุณาตรวจในกลุ่มก่อน');
 if(!isFinite(age)||age<0||age>=23*60*60*1000)throw Error('พักการแจ้ง: เกินช่วงส่งซ้ำอย่างปลอดภัย กรุณาตรวจในกลุ่มก่อน ไม่ต้องลงบิลซ้ำ');
}
// GET diagnostics only. Tokens remain server-side and are never included in results.
function lbLineCandidates_(){
 var prop=PropertiesService.getScriptProperties(),out=[],seen=[];
 ['POS_LINE_ACCESS_TOKEN','POS_LINE_ACCESS_TOKEN_1','POS_LINE_ACCESS_TOKEN_2'].forEach(function(slot){
  var token=String(prop.getProperty(slot)||'').trim();
  if(slot==='POS_LINE_ACCESS_TOKEN'&&!token)token=String(prop.getProperty('ACCESS_TOKEN')||'').trim();
  if(token&&seen.indexOf(token)<0){out.push({slot:slot,token:token});seen.push(token);}
 });
 return out;
}
function lbSelectLineBot_(){
 var group=String(PropertiesService.getScriptProperties().getProperty('POS_GROUP_ID')||'').trim(),candidates=lbLineCandidates_(),checks=[],active=[];
 if(!group)throw Error('ยังไม่ได้ตั้งค่า POS_GROUP_ID');
 if(!candidates.length)throw Error('ยังไม่ได้ตั้งค่า POS_LINE_ACCESS_TOKEN / POS_LINE_ACCESS_TOKEN_1 / POS_LINE_ACCESS_TOKEN_2');
 var requests=candidates.map(function(c){return {url:'https://api.line.me/v2/bot/group/'+encodeURIComponent(group)+'/summary',method:'get',headers:{Authorization:'Bearer '+c.token},muteHttpExceptions:true};}),responses;
 try{responses=UrlFetchApp.fetchAll(requests);}catch(ignore){throw Error('ตรวจบอตในกลุ่มไม่ได้ กรุณาตรวจการเชื่อมต่อ LINE แล้วลองอีกครั้ง');}
 candidates.forEach(function(c,i){
  try{
   var response=responses[i],code=response.getResponseCode();
   if(code!==200){checks.push(c.slot+': HTTP '+code);return;}
   var summary=JSON.parse(response.getContentText());
   if(summary.groupId!==group){checks.push(c.slot+': กลุ่มไม่ตรง');return;}
   var info=UrlFetchApp.fetch('https://api.line.me/v2/bot/info',{method:'get',headers:{Authorization:'Bearer '+c.token},muteHttpExceptions:true});
   if(info.getResponseCode()!==200){checks.push(c.slot+': อ่านชื่อบอตไม่ได้');return;}
   var bot=JSON.parse(info.getContentText());if(!bot.userId)throw Error('missing bot ID');
   if(!active.some(function(b){return b.botId===bot.userId;}))active.push({token:c.token,slot:c.slot,botId:bot.userId,basicId:String(bot.basicId||''),name:String(bot.displayName||''),groupId:group,groupName:String(summary.groupName||'')});
  }catch(ignore){checks.push(c.slot+': ตรวจการเชื่อมต่อไม่ได้');}
 });
 if(!active.length)throw Error('ไม่มีบอตที่ยืนยันสิทธิ์ในกลุ่มได้ · '+checks.join(' · ')+' · ตรวจ Token และเชิญบอตเข้ากลุ่ม');
 if(active.length!==1)throw Error('พบหลายบอตที่เข้าถึงกลุ่มได้ กรุณาตรวจ POS_GROUP_ID และการตั้งค่า');
 active[0].checks=checks;return active[0];
}
/** A private Drive link for this bill only. Never widens sharing. */
function lbReceiptLink_(event){
 if(event.type!=='SALE'||!event.data.photoId)return '';
 var photo=lbEvents_(event.issue).filter(function(e){return e.id===event.data.photoId&&e.type==='PHOTO'&&e.issue===event.issue&&e.data.kind==='receipt';})[0];
 if(!photo||!photo.data.fileId||!/^[-A-Za-z0-9_]+$/.test(photo.data.fileId))return '';
 return '\n📎 รูปแนบบิล '+event.id+'\nhttps://drive.google.com/file/d/'+photo.data.fileId+'/view';
}
// Stable issue number avoids duplicate folders when a booth is renamed.
function lbUploadFolder_(root,issue,day){
 if(!/^EVT-[A-Za-z0-9-]+$/.test(issue))throw Error('เลขใบเบิกบูธไม่ถูกต้อง');
 if(day!==undefined&&(!/^\d{4}-\d{2}-\d{2}$/.test(day)||isNaN(Date.parse(day+'T00:00:00Z'))||new Date(day+'T00:00:00Z').toISOString().slice(0,10)!==day))throw Error('วันที่จัดเก็บไม่ถูกต้อง');
 var folders=root.getFoldersByName(issue),booth=folders.hasNext()?folders.next():root.createFolder(issue);
 if(day===undefined)return booth;
 var dated=booth.getFoldersByName(day);return dated.hasNext()?dated.next():booth.createFolder(day);
}
function lbUpload_(p,role){
 var lock=LockService.getScriptLock();lock.waitLock(25000);
 try{
  if(p.kind==='product')lbRequireBoss_(role);
  if(!p.requestId)throw Error('ไม่พบเลขคำขอแนบรูป');
  var all=p.issueNo?lbEvents_(p.issueNo):[],old=lbRequestEvent_(p.requestId);
  if(old){if(old.type!=='PHOTO'||old.issue!==(p.issueNo||''))throw Error('เลขคำขอแนบรูปซ้ำ');return {success:true,duplicate:true,id:old.id,data:old.data};}
  var prop=PropertiesService.getScriptProperties(),folderId=prop.getProperty('POS_UPLOAD_FOLDER_ID');
  if(!folderId)throw Error('ตั้งค่าโฟลเดอร์รูปก่อน');
  if(!/^image\/(jpeg|png|webp)$/.test(p.mime)||typeof p.base64!=='string'||p.base64.length>2800000)throw Error('รองรับ JPG PNG WEBP ไม่เกิน 2 MB');
  var bytes=Utilities.base64Decode(p.base64);if(bytes.length>2000000)throw Error('รูปเกิน 2 MB');
  if(p.kind!=='product'){var state=lbState_(p.issueNo,all);if(!state.received||state.closed||state.dayClosed)throw Error('บูธยังไม่เปิดขายหรือปิดยอดแล้ว');}
  var root=DriveApp.getFolderById(folderId),folder=root;
  if(p.kind!=='product')folder=lbUploadFolder_(root,p.issueNo,lbDay_());
  var file=folder.createFile(Utilities.newBlob(bytes,p.mime,'POS-'+Utilities.getUuid()+'.'+(p.mime==='image/jpeg'?'jpg':p.mime.split('/')[1])));
  var data={url:file.getUrl(),image:p.kind==='product'?file.getUrl():'',fileId:file.getId(),folderId:folder.getId(),kind:p.kind==='product'?'product':'receipt'};
  return lbAppend_('PHOTO',p,data);
 }finally{lock.releaseLock();}
}
function lbApi_(req){try{var prop=PropertiesService.getScriptProperties(),key=prop.getProperty('POS_API_KEY');if(!key||req.apiKey!==key)throw Error('ไม่ได้รับอนุญาต');var p=req.payload||{},role=req.role;if(req.action==='login'){var cache=CacheService.getScriptCache(),bucket='pos-login-'+String(req.clientKey||'unknown'),tries=Number(cache.get(bucket)||0);if(tries>=10)throw Error('ลองเข้าสู่ระบบมากเกินไป รอ 10 นาที');cache.put(bucket,String(tries+1),600);var boss=prop.getProperty('BOSS_PIN'),team=prop.getProperty('POS_TEAM_PIN');if(boss&&String(p.pin)===boss)role='boss';else if(team&&String(p.pin)===team)role='team';else throw Error('PIN ไม่ถูกต้อง');cache.remove(bucket);return lbJson_({success:true,role:role});}if(['boss','team'].indexOf(role)<0)throw Error('กรุณาเข้าสู่ระบบ');var result;if(req.action==='lineSummaryPreview'){lbRequireBoss_(role);result=lbManualSummary_(p.issueNo);}else if(req.action==='sendLineSummary'){lbRequireBoss_(role);result=lbSendManualSummary_(p);}else if(req.action==='sendSaleLine'){result=lbSendSaleLine_(p,role);}else if(req.action==='lineQuota')result=lbLineQuota_();else if(req.action==='history')result=lbHistory_(p);else if(req.action==='productImages'){result=p.boothScoped===true?lbScopedImages_(p):lbLegacyImages_(p);}else if(req.action==='init')result=lbSnapshot_(p.issueNo||'',p);else if(['receive','sale','void','closeDay'].indexOf(req.action)>=0)result=lbMutate_(req.action,p,role);else if(['restock','receiveRestock','stockOut'].indexOf(req.action)>=0)result=lbMovement_(req.action,p,role);else if(req.action==='upload'){if(p.kind==='product')lbRequireBoss_(role);result=lbUpload_(p,role);}else if(['promotionList','boothPromotionPriceSave','promotionSave'].indexOf(req.action)>=0){
 if(role!=='boss')throw Error('เฉพาะบอสเท่านั้นที่แก้โปรโมชั่นได้');
 if(req.action==='promotionList')result=lbPromotionOptions_(p.scopeIssue);
 else if(req.action==='boothPromotionPriceSave')result=lbBoothPromotionPriceSave_(p);
 else result=lbPromotionSave_(p);
 }else if(req.action==='bundlePriceSave'){if(role!=='boss')throw Error('เฉพาะบอสเท่านั้นที่แก้ราคาเซตได้');result=lbSaveBundlePrice_(p);}else if(req.action==='catalogSave'){if(role!=='boss')throw Error('เฉพาะบอสเท่านั้นที่แก้ราคากลางได้');var price=posMoney_(p.price);var url=String(p.image||'');if(url&&!/^https:\/\//.test(url))throw Error('รูปต้องเป็น HTTPS');var sh=lbSetup_().getSheetByName(POS_SHEETS_.products),rows=posRows_(sh),i=rows.findIndex(function(r){return String(r[0])===p.sku;});if(i<0)throw Error('ไม่พบสินค้า');sh.getRange(i+2,3,1,2).setValues([[price,url]]);result={success:true};}else if(req.action==='retryNotify'){lbRequireBoss_(role);var deliveryLock=LockService.getScriptLock();deliveryLock.waitLock(25000);try{var pending=lbEvents_().filter(function(e){return lbShouldNotify_(e)&&e.notify.indexOf('PENDING')===0;}).slice(0,10);pending.forEach(function(e){try{lbDeliver_(e.id);}catch(ignore){}});var after=lbEvents_(),statuses=pending.map(function(e){return after.filter(function(x){return x.id===e.id;})[0];});result={success:true,attempted:pending.length,sent:statuses.filter(function(e){return e&&e.notify==='SENT';}).length,remaining:after.filter(function(e){return lbShouldNotify_(e)&&e.notify.indexOf('PENDING')===0;}).length};}finally{deliveryLock.releaseLock();}}else throw Error('คำสั่งไม่รองรับ');return lbJson_({success:true,result:result});}catch(err){var rejected=false;if(key&&req.apiKey===key)try{rejected=!req.payload||!req.payload.requestId||!lbRequestEvent_(req.payload.requestId);}catch(ignore){}return lbJson_({success:false,error:String(err.message||err),rejected:rejected});}}
function lbJson_(x){return ContentService.createTextOutput(JSON.stringify(x)).setMimeType(ContentService.MimeType.JSON);}
function setupLilbullePOSV11(){lbSetup_();return 'สร้างตาราง V11 สำเร็จ ไม่แก้ไขยอดสต็อกเดิม';}

/** V11.1 operations: replenishments stay under the original EventIssue number. */
function lbKindName_(kind){return {FREE:'แจก',TESTER:'เทสเตอร์',DAMAGE:'ชำรุด'}[kind]||kind;}
function lbMovementSummary_(state,day){var map={};(state.movements||[]).filter(function(e){return e.type==='OUT'&&e.day===day;}).forEach(function(e){e.data.lines.forEach(function(l){var key=e.data.kind+'|'+l.sku;if(!map[key])map[key]={kind:e.data.kind,sku:l.sku,name:l.name,qty:0};map[key].qty+=l.qty;});});return Object.keys(map).map(function(k){return map[k];});}
function lbNonSaleLot_(issue,sku,exp){return lbEvents_(issue).filter(function(e){return e.type==='OUT';}).reduce(function(q,e){return q+e.data.lines.reduce(function(a,l){return a+(l.sku===sku&&normalizeExpKey(l.exp)===normalizeExpKey(exp)?l.qty:0);},0);},0);}
function lbUnreturnableLot_(issue,sku,exp){var state=lbState_(issue),l=state.lots.filter(function(l){return l.sku===sku&&normalizeExpKey(l.exp)===normalizeExpKey(exp);})[0];return l?l.sold+l.out+l.pending:0;}
function lbWarehouse_(){var ss=lbSetup_(),sh=ss.getSheetByName('Stock');if(!sh)return [];var result={};getStockRows(sh).forEach(function(r){if(r.qty<=0)return;var sku;try{sku=lbSku_(r.full);}catch(ignore){return;}var key=lbKey_(sku,r.exp);if(!result[key])result[key]={key:key,sku:sku,exp:r.exp,qty:0};result[key].qty+=r.qty;});return Object.keys(result).map(function(k){return result[k];});}
function lbCell_(v){return {userEnteredValue:typeof v==='number'?{numberValue:v}:{stringValue:String(v===undefined||v===null?'':v)}};}
function lbAppendRequest_(sheet,rows){return {appendCells:{sheetId:sheet.getSheetId(),rows:rows.map(function(r){return {values:r.map(lbCell_)};}),fields:'userEnteredValue'}};}
function lbAtomicRestock_(issueNo,transfer,staff,allowClosed){
 var transferId=String(transfer&&transfer.id||'').trim();if(!transferId)throw Error('ไม่พบรหัสรายการเติม POS');
 var ss=SpreadsheetApp.openById(SS_ID),sync=ss.getSheetByName('POSRestockSync');if(!sync){sync=ss.insertSheet('POSRestockSync');sync.appendRow(['TransferID','IssueNo','Status','At','Detail']);}
 var syncRows=sync.getLastRow()>1?sync.getRange(2,1,sync.getLastRow()-1,5).getValues():[],prior=syncRows.filter(function(r){return String(r[0])===transferId;})[0];if(prior){if(String(prior[2])==='DONE')return {success:true,duplicate:true,transferId:transferId};throw Error('รายการเติมเริ่มตัดคลังแล้วแต่ยังไม่เสร็จ ตรวจชีต POSRestockSync ก่อนทำซ้ำ');}
 var booth=getEventOutstandingMap_()[String(issueNo)];if(!booth)throw Error('ไม่พบใบเบิกบูธ '+issueNo);if(!allowClosed&&String(booth.status).trim()==='ปิดแล้ว')throw Error('ใบเบิกบูธปิดแล้ว');
 var lines=transfer.data&&transfer.data.lines||[];if(!lines.length)throw Error('ไม่พบรายการสินค้าเติม');var stockSheet=ss.getSheetByName('Stock');if(!stockSheet)throw Error('ไม่พบชีต Stock');var stockRows=getStockRows(stockSheet),issueRows=[],auditRows=[],details=[];
 lines.forEach(function(l){var info=getProductInfo(l.full||l.name||l.sku),exp=formatExpForSheet_(l.exp),qty=Number(l.qty);if(!Number.isSafeInteger(qty)||qty<1)throw Error('จำนวนเติมไม่ถูกต้อง');var plan=planExactEventLot_(stockRows,info.full,qty,exp);plan.forEach(function(seg){var actualExp=formatExpForSheet_(seg.row.exp||exp),source='POS_RESTOCK:'+transferId;issueRows.push([new Date(),String(issueNo),booth.eventName,info.full,actualExp,seg.cut,'POS เติม '+transferId,'เปิด',booth.location||'']);auditRows.push([new Date(),String(issueNo),'เบิกเติมจาก POS',info.full,actualExp,-seg.cut,seg.before,seg.after,staff||'POS',source,booth.eventName]);details.push(info.full+' ×'+seg.cut+' Exp '+actualExp);});});
 var markerRow=sync.getLastRow()+1;sync.appendRow([transferId,String(issueNo),'PREPARED',new Date(),JSON.stringify(details)]);SpreadsheetApp.flush();
 applyStockRowsToSheet(stockSheet,stockRows);appendRowsWithTextExp_(ensureEventSheets_().issueSheet,issueRows,5);appendRowsWithExpiryText_(ensureControlSheets_().auditSheet,auditRows,5);SpreadsheetApp.flush();sync.getRange(markerRow,3).setValue('DONE');SpreadsheetApp.flush();return {success:true,transferId:transferId,issueNo:String(issueNo),details:details};
}
function lbSyncExistingRestocksToWarehouse(issueNo){var lock=LockService.getScriptLock();lock.waitLock(30000);try{issueNo=posText_(issueNo,100);if(!issueNo)throw Error('ระบุเลขเบิกบูธ');var events=lbEvents_(issueNo),receipts=events.filter(function(e){return e.type==='RESTOCK_RECEIVE';}),results=[];receipts.forEach(function(r){var transfer=events.filter(function(e){return e.type==='RESTOCK'&&e.id===r.data.transferId;})[0];if(!transfer)throw Error('ไม่พบรายการเติมต้นทาง '+r.data.transferId);results.push(lbAtomicRestock_(issueNo,transfer,r.staff,true));});return {success:true,issueNo:issueNo,processed:results.length,results:results};}finally{lock.releaseLock();}}
function lbMovement_(action,p,role){
 var lock=LockService.getScriptLock();lock.waitLock(25000);
 try{
  p.requestId=posText_(p.requestId,120);p.staff=posText_(p.staff,80);p.issueNo=posText_(p.issueNo,100);
  if(!/^[A-Za-z0-9_-]{1,120}$/.test(p.requestId)||!p.staff||!p.issueNo)throw Error('ข้อมูลรายการไม่ครบ');
  var types={restock:'RESTOCK',receiveRestock:'RESTOCK_RECEIVE',stockOut:'OUT'},events=[],old=lbRequestEvent_(p.requestId);
  if(old){if(old.type!==types[action]||old.issue!==p.issueNo)throw Error('รหัสคำขอซ้ำกับรายการอื่น');return {success:true,id:old.id,data:old.data,duplicate:true};}
  var state=lbState_(p.issueNo,events=lbEvents_(p.issueNo));if(state.closed||state.dayClosed)throw Error('บูธปิดงานหรือปิดยอดวันนี้แล้ว');if(!state.received)throw Error('ตรวจรับใบเบิกเริ่มต้นก่อน');
  if(action==='receiveRestock'){
   var transfer=state.pendingRestocks.filter(function(t){return t.id===p.transferId;})[0];if(!transfer)throw Error('ไม่พบรายการเติมที่รอตรวจรับ');
   if(!Array.isArray(p.counts)||p.counts.length!==transfer.data.lines.length)throw Error('นับให้ครบทุกล็อตที่เติม');
   var seen={};p.counts.forEach(function(c){var l=transfer.data.lines.filter(function(l){return l.key===c.key;})[0];if(!l||seen[c.key])throw Error('ล็อตไม่ถูกต้องหรือซ้ำ');seen[c.key]=true;if(lbQty_(c.actual,true)!==l.qty)throw Error('จำนวนเติมไม่ตรง กรุณาให้ทีมงานตรวจใหม่');});
   lbAtomicRestock_(p.issueNo,transfer,p.staff); return lbAppend_('RESTOCK_RECEIVE',p,{transferId:transfer.id,counts:p.counts,note:posText_(p.note,500)});
  }
  if(!Array.isArray(p.items)||!p.items.length||p.items.length>30)throw Error('เลือกสินค้า 1–30 ล็อต');
  if(posText_(p.note,500).length<5)throw Error('ระบุเหตุผลหรือหมายเหตุอย่างน้อย 5 ตัวอักษร');
  var catalog=lbCatalog_(),seen={},lines=[];
  if(action==='stockOut'){
   if(['FREE','TESTER','DAMAGE'].indexOf(p.kind)<0)throw Error('ประเภทรายการไม่ถูกต้อง');
   p.items.forEach(function(x){var l=state.lots.filter(function(l){return l.key===x.key;})[0];if(!l||seen[x.key])throw Error('ล็อตไม่ถูกต้องหรือซ้ำ');seen[x.key]=true;var qty=lbQty_(x.qty,false);var product=catalog.filter(function(c){return c.sku===l.sku;})[0];lines.push({key:l.key,sku:l.sku,exp:l.exp,name:product?product.name:l.sku,qty:qty});});
   return lbAppend_('OUT',p,{kind:p.kind,lines:lines,note:posText_(p.note,500)});
  }
  if(action!=='restock')throw Error('คำสั่งไม่รองรับ');lbRequireBoss_(role);
  p.items.forEach(function(x){var sku=posText_(x.sku,60),exp=formatExpForSheet_(x.exp),key=lbKey_(sku,exp);if(seen[key])throw Error('เลือกล็อตซ้ำ');seen[key]=true;
    if(!exp||exp==='-')throw Error('กรุณาเลือกวันหมดอายุของ '+sku);
    var qty=lbQty_(x.qty,false),product=catalog.filter(function(c){return c.sku===sku;})[0];if(!product)throw Error('ไม่พบสินค้าใน POS');
    lines.push({key:key,sku:sku,full:getProductInfo(sku).full,exp:exp,name:product.name,qty:qty});
  });
  // Record only a POS virtual transfer; warehouse staff records physical issue separately.
  // NO Stock, EventIssue, AuditLog, SalesLog or StockIn writes here.
  return lbAppend_('RESTOCK',p,{lines:lines,note:posText_(p.note,500),inventoryEffect:'NONE',requiresWarehouseIssue:true});
 }finally{lock.releaseLock();}
}
/** Read only images explicitly linked in product catalogue. No generated substitute. */
function lbProductImage_(source,sku){
 if(!source)return '';var match=String(source).match(/\/d\/([A-Za-z0-9_-]+)/)||String(source).match(/[?&]id=([A-Za-z0-9_-]+)/);
 if(!match)return /^https:\/\//.test(source)?source:'';
 try{var cache=CacheService.getScriptCache(),key='lb-product-image-'+match[1],saved=cache.get(key);if(saved)return saved;
  var file=DriveApp.getFileById(match[1]),mime=file.getMimeType();if(!/^image\/(jpeg|png|webp)$/.test(mime))return '';
  var blob=file.getThumbnail();if(!blob&&file.getSize()<=350000)blob=file.getBlob();if(!blob)return '';
  var result='data:'+blob.getContentType()+';base64,'+Utilities.base64Encode(blob.getBytes());if(result.length<90000)cache.put(key,result,600);return result;
 }catch(ignore){return '';}
}

function lbHistoryRows_(events,booths,p){
 var voids={},photos={},lineByBill={};events.forEach(function(e){if(e.type==='VOID')voids[e.issue+'|'+e.data.billId]=e;if(e.type==='PHOTO'&&e.data.kind==='receipt')photos[e.id]=e;if(e.type==='SUMMARY'&&e.data&&e.data.billId)lineByBill[e.issue+'|'+e.data.billId]=e;});
 var query=String(p.query||'').trim().toLowerCase(),day=String(p.day||'');
 if(day&&!/^\d{4}-\d{2}-\d{2}$/.test(day))throw Error('วันที่ไม่ถูกต้อง');
 var rows=events.filter(function(e){return e.type==='SALE'&&(!p.issueNo||e.issue===p.issueNo)&&(!day||e.day===day);}).map(function(e){
 var v=voids[e.issue+'|'+e.id],photo=photos[e.data.photoId],b=booths.filter(function(b){return b.id===e.issue;})[0];
 var line=lineByBill[e.issue+'|'+e.id];return {id:e.id,issue:e.issue,boothName:b?b.name:e.issue,day:e.day,at:e.at,staff:e.staff,payment:e.data.payment,total:e.data.total,lines:e.data.lines,note:e.data.note||'',status:v?'VOID':'PAID',voidNote:v?v.data.note:'',voidStaff:v?v.staff:'',voidAt:v?v.at:'',notify:e.notify,lineStatus:line?line.notify:'NONE',lineError:line?line.error:'',photoUrl:photo&&photo.issue===e.issue&&/^[-A-Za-z0-9_]+$/.test(photo.data.fileId||'')?'https://drive.google.com/file/d/'+photo.data.fileId+'/view':''};
 }).filter(function(r){return (!p.status||r.status===p.status)&&(!query||[r.id,r.staff,r.note,r.boothName,r.payment].concat(r.lines.map(function(l){return l.name;})).join(' ').toLowerCase().indexOf(query)>=0);}).sort(function(a,b){return b.at.localeCompare(a.at)||b.id.localeCompare(a.id);});
 var offset=Math.max(0,Math.floor(Number(p.offset)||0)),active=rows.filter(function(r){return r.status==='PAID';});
 return {rows:rows.slice(offset,offset+50),count:rows.length,offset:offset,total:active.reduce(function(a,r){return a+r.total;},0),paidCount:active.length,voidCount:rows.length-active.length,booths:booths};
}
function lbHistory_(p){if(p.boothScoped!==true)return lbLegacyHistory_(p);var issue=posText_(p.issueNo,100);if(!issue)throw Error('เลือกบูธก่อนดูประวัติ');var rows=lbRowsFor_(lbSetup_().getSheetByName('EventIssue'),2,issue,9);if(!rows.length)throw Error('ไม่พบใบเบิกบูธ');return lbHistoryRows_(lbEvents_(issue),[{id:issue,name:String(rows[0][2])}],p);}

// V12.1.6 | LINE quota diagnostics: GET only, never sends or retries notifications.
function lbLineSafeMessage_(raw,token){
 var message='';try{var body=JSON.parse(String(raw||''));message=typeof body.message==='string'?body.message:'';}catch(ignore){}
 if(token)message=message.split(token).join('[REDACTED]');
 return message.replace(/Bearer\s+[^\s"']+/gi,'Bearer [REDACTED]').replace(/[\r\n\t]/g,' ').slice(0,220);
}
function lbLineError_(code,raw,token){
 var message=lbLineSafeMessage_(raw,token);return 'LINE HTTP '+code+(message?' · '+message:'');
}
function lbLineFailureKind_(message){
 var text=String(message||'');
 if(/monthly limit/i.test(text))return 'MONTHLY_LIMIT';
 if(/429/.test(text)&&/rate limit|too many requests/i.test(text))return 'RATE_LIMIT';
 if(/429/.test(text))return 'UNKNOWN_429';
 if(/HTTP (401|403)/.test(text))return 'AUTH';return 'OTHER';
}
function lbLineQuotaValues_(quota,usage){
 var limited=quota&&quota.type==='limited',limit=limited&&typeof quota.value==='number'&&isFinite(quota.value)&&quota.value>=0?quota.value:null;
 var used=usage&&typeof usage.totalUsage==='number'&&isFinite(usage.totalUsage)&&usage.totalUsage>=0?usage.totalUsage:null;
 return {type:quota&&quota.type||'unknown',limit:limit,used:used,remaining:limit!==null&&used!==null?Math.max(0,limit-used):null};
}
function lbLineRead_(path,token){
 try{
  var response=UrlFetchApp.fetch('https://api.line.me/v2/bot/message/'+path,{method:'get',headers:{Authorization:'Bearer '+token},muteHttpExceptions:true});
  var code=response.getResponseCode(),raw=response.getContentText();
  if(code!==200)return {ok:false,error:lbLineError_(code,raw,token)};
  var body;try{body=JSON.parse(raw);}catch(ignore){return {ok:false,error:'LINE ส่งข้อมูลที่อ่านไม่ได้'};}
  return {ok:true,data:body};
 }catch(ignore){return {ok:false,error:'เชื่อมต่อ LINE ไม่สำเร็จ กรุณาตรวจอีกครั้งภายหลัง'};}
}
function lbLineQuota_(){
 var prop=PropertiesService.getScriptProperties(),selected=lbSelectLineBot_(),token=selected.token;
 var quota=lbLineRead_('quota',token),usage=lbLineRead_('quota/consumption',token),values=lbLineQuotaValues_(quota.ok?quota.data:null,usage.ok?usage.data:null);
 var result={checkedAt:new Date().toISOString(),notificationPolicy:'MANUAL_SUMMARY',approximate:true,type:values.type,limit:values.limit,used:values.used,remaining:values.remaining,errors:[],pendingCount:null,failures:[]};
 result.activeBot={name:selected.name,basicId:selected.basicId,slot:selected.slot,groupName:selected.groupName};
 result.botChecks=selected.checks;
 if(!quota.ok)result.errors.push(quota.error);if(!usage.ok)result.errors.push(usage.error);
 try{
  // Read the existing ledger directly: diagnostic checks must not create sheets or modify bills.
  var id=prop.getProperty('SS_ID');if(!id)throw Error('SS_ID missing');
  var sheet=SpreadsheetApp.openById(id).getSheetByName(LB_LEDGER);
  var rows=sheet?posRows_(sheet):[],pending=rows.filter(function(row){return lbRowShouldNotify_(row)&&String(row[8]).indexOf('PENDING')===0;});
  result.pendingCount=pending.length;
  result.failures=pending.slice(-5).reverse().map(function(row){var message=String(row[9]||'').split(token).join('[REDACTED]').slice(0,300);return {id:String(row[0]),day:lbNormalizeDay_(row[4]),kind:lbLineFailureKind_(message),message:message||'ยังไม่มีรายละเอียดข้อผิดพลาด'};});
 }catch(ignore){result.errors.push('อ่านรายการข้อความค้างไม่ได้ แต่ยังแสดงผลโควตาจาก LINE ได้');}
 return result;
}
// Run from Apps Script editor for diagnosis even before updating the web. Does not send LINE.
function lbCheckLineQuota(){var result=lbLineQuota_();Logger.log(JSON.stringify(result,null,2));return result;}

// Optional cleanup affects only stale bill notification columns, never sales or new marked bills.
function lbMarkOldBillNotificationsSkipped(){
 var lock=LockService.getScriptLock();lock.waitLock(25000);
 try{var sh=lbSetup_().getSheetByName(LB_LEDGER),rows=posRows_(sh),skipped=0;
 rows.forEach(function(row,i){if(['SALE','VOID'].indexOf(String(row[2]))>=0&&String(row[8]).indexOf('PENDING')===0&&!lbRowShouldNotify_(row)){sh.getRange(i+2,9,1,2).setValues([['NONE','งดส่งรายบิลเก่าก่อนเปิดโหมดแจ้งทุกบิล']]);skipped++;}});
 SpreadsheetApp.flush();var result={policy:'BILL_AND_CLOSE',skippedOldBillNotifications:skipped};Logger.log(JSON.stringify(result));return result;
 }finally{lock.releaseLock();}
}

// Global suggested set prices; composition remains fixed and each actual bill retains its own price.
var LB_BUNDLE_DEFAULTS=[
 {id:'balm-lotion',name:'บาม + โลชั่น',price:690,components:[{sku:'balm',qty:1},{sku:'lotion',qty:1}]},
 {id:'balm-duo',name:'บาม 2 ชิ้น',price:590,components:[{sku:'balm',qty:2}]},
 {id:'mozzie-duo',name:'สเปรย์กันยุง 2 ชิ้น',price:350,components:[{sku:'mozzie',qty:2}]},
 {id:'foam-duo',name:'โฟม 2 ชิ้น',price:490,components:[{sku:'foam',qty:2}]},
 {id:'spray-duo',name:'แอลกอฮอล์ 2 ชิ้น',price:150,components:[{sku:'spray',qty:2}]},
 {id:'set-1',name:'ชุด SET 1 · ครบ 5 ตัว',price:1290,components:[{sku:'balm',qty:1},{sku:'lotion',qty:1},{sku:'mozzie',qty:1},{sku:'foam',qty:1},{sku:'spray',qty:1}]}
 ,{id:'spray-four',name:'แอลกอฮอล์ 4 ขวด',price:300,components:[{sku:'spray',qty:4}]}
 ,{id:'mozzie-trio',name:'กันยุง 3 ขวด',price:450,components:[{sku:'mozzie',qty:3}]}
 ,{id:'lotion-duo',name:'โลชั่น 2 หลอด',price:690,components:[{sku:'lotion',qty:2}]}
];
function lbBundlePrices_(){
 var ss=lbSetup_(),sh=ss.getSheetByName('LilbullePOS_BundlePrices'),rows=sh?posRows_(sh):[];
 return LB_BUNDLE_DEFAULTS.map(function(b){var row=rows.filter(function(r){return String(r[0])===b.id;})[0];return {id:b.id,price:row?Number(row[1]):b.price,revision:row?String(row[2]):''};});
}
function lbSaveBundlePrice_(p){
 var base=LB_BUNDLE_DEFAULTS.filter(function(b){return b.id===p.id;})[0];if(!base)throw Error('ไม่พบเซต');
 var price=Number(p.price);if(p.price===''||!isFinite(price)||price<=0||price>1000000||Math.abs(price*100-Math.round(price*100))>0.000001)throw Error('กรอกราคามากกว่า 0 ทศนิยมไม่เกิน 2 ตำแหน่ง และไม่เกิน 1,000,000 บาท');
 var lock=LockService.getScriptLock();lock.waitLock(25000);
 try{
  var ss=lbSetup_(),sh=ss.getSheetByName('LilbullePOS_BundlePrices'),rows=sh?posRows_(sh):[],index=rows.findIndex(function(r){return String(r[0])===p.id;}),current=index>=0?String(rows[index][2]):'';
  if(typeof p.revision!=='string'||p.revision!==current)throw Error('ราคาเซตนี้ถูกแก้จากเครื่องอื่นแล้ว กรุณาเปิดหน้าราคาใหม่ก่อนบันทึก');
  if(!sh){posGetSheet_(ss,'LilbullePOS_BundlePrices',['ID','Price','Revision','UpdatedAt','Staff']);sh=ss.getSheetByName('LilbullePOS_BundlePrices');}
  var revision=Utilities.getUuid(),row=[p.id,Math.round(price*100)/100,revision,new Date(),String(p.staff||'').replace(/^=/,"'=")];
  if(index>=0)sh.getRange(index+2,1,1,5).setValues([row]);else sh.appendRow(row);
  SpreadsheetApp.flush();return {success:true,id:p.id,price:row[1],revision:revision};
 }finally{lock.releaseLock();}
}

// No sale, void or close sends LINE. Only an explicit authenticated summary request does.
function lbManualSummary_(issue,events){
 var state=lbState_(issue,events),day=lbDay_(),sum=lbSummary_(state,day),closed=state.events.filter(function(e){return e.type==='CLOSE'&&e.day===day;}).slice(-1)[0],text;
 if(closed)text=lbDailyCloseText_(closed,state.name);
 else{
  var payNames={CASH:'เงินสด',TRANSFER:'เงินโอน',CARD:'บัตร',OTHER:'อื่น ๆ'};
  text='บูธ '+String(state.name).slice(0,100)+'\nวันที่ '+day+' · สรุปยอดระหว่างวัน\nยอดขาย '+Number(sum.total).toFixed(2)+' บาท / '+sum.bills+' บิล';
  sum.products.filter(function(p){return p.qty!==0;}).forEach(function(p){text+='\n• '+p.name+' ขาย '+p.qty+' ชิ้น = '+Number(p.total).toFixed(2)+' บาท';});
  Object.keys(sum.money).filter(function(k){return sum.money[k]!==0;}).forEach(function(k){text+='\n'+(payNames[k]||k)+' ตามบิล '+Number(sum.money[k]).toFixed(2)+' บาท';});
  if(sum.movements.length){text+='\nแจก / เทสเตอร์ / ชำรุด';sum.movements.filter(function(m){return m.qty!==0;}).forEach(function(m){text+='\n• '+lbKindName_(m.kind)+' '+m.name+' '+m.qty+' ชิ้น';});}
  var balances={};state.lots.forEach(function(l){balances[l.sku]=(balances[l.sku]||0)+l.remaining;});var names={balm:'Baby Rich Balm',lotion:'Organic Lotion',foam:'Baby Foam',mozzie:'Mozzie Guard',spray:'Sanitizer Spray'};
  text+='\nคงเหลือตามระบบ (ยังไม่ได้ตรวจนับปิดวัน)';Object.keys(balances).forEach(function(k){text+='\n• '+(names[k]||k)+' '+balances[k]+' ชิ้น';});
 }
 if(text.length>35000)throw Error('สรุปยาวเกินกำหนด กรุณาตรวจรายการก่อนส่ง');
 var hash=Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,issue+'|'+day+'|'+text,Utilities.Charset.UTF_8).map(function(b){return ('0'+((b+256)%256).toString(16)).slice(-2);}).join('');
 return {issueNo:issue,day:day,total:sum.total,bills:sum.bills,text:text,previewKey:hash};
}
function lbSendManualSummary_(p){
 if(!/^[A-Za-z0-9_-]{1,120}$/.test(String(p.requestId||'')))throw Error('ไม่พบเลขคำขอส่งสรุป');
 var lock=LockService.getScriptLock();lock.waitLock(25000);
 try{
  var events=lbEvents_(p.issueNo),old=lbRequestEvent_(p.requestId);
  if(old&&(old.type!=='SUMMARY'||old.issue!==p.issueNo))throw Error('เลขคำขอซ้ำกับรายการอื่น');
  if(!old){
   var preview=lbManualSummary_(p.issueNo,events);
   if(preview.previewKey!==p.previewKey)throw Error('ยอดเปลี่ยนจากหน้าตัวอย่างแล้ว กรุณาเปิดสรุปใหม่ก่อนส่ง');
   old=events.filter(function(e){return e.type==='SUMMARY'&&e.issue===p.issueNo&&e.day===preview.day&&e.data.previewKey===preview.previewKey;}).slice(-1)[0];
   if(!old){var added=lbAppend_('SUMMARY',p,{notificationPolicy:'MANUAL_SUMMARY',manualText:preview.text,previewKey:preview.previewKey});old={id:added.id,type:'SUMMARY',issue:p.issueNo,data:added.data,notify:'PENDING'};}
  }
  if(old.notify==='SENT')return {success:true,id:old.id,duplicate:true,notificationStatus:'SENT'};
  // User clicked send/retry; preserve the exact original body and retry key.
  try{lbDeliver_(old.id);return {success:true,id:old.id,notificationStatus:'SENT'};}
  catch(err){return {success:true,id:old.id,notificationStatus:'PENDING',notificationPending:true,notificationError:String(err.message||err).slice(0,300)};}
 }finally{lock.releaseLock();}
}

// Individual bill messages are sent only after a staff member presses the bill button.
function lbManualSaleText_(bill,events){
 var state=lbState_(bill.issue,events),d=bill.data,payNames={CASH:'เงินสด',TRANSFER:'โอนเงิน',CARD:'บัตร',OTHER:'อื่น ๆ'};
 return 'บูธ '+String(state.name).slice(0,100)+' งาน '+String(state.location||'').slice(0,100)+' วันที่ '+bill.day+'\nบันทึกขายสำเร็จ\n'+d.lines.map(function(l,i){return (i+1)+'. '+l.name+' ×'+l.qty+' @'+Number(l.price).toFixed(2)+' = '+(l.qty*l.price).toFixed(2)+' บาท';}).join('\n')+'\nยอดบิล '+Number(d.total).toFixed(2)+' บาท · '+(payNames[d.payment]||d.payment)+'\nผู้ขาย '+bill.staff+(d.note?'\nหมายเหตุ '+String(d.note).slice(0,500):'')+'\nยอดขายวันนี้ '+lbSummary_(state,bill.day).total.toFixed(2)+' บาท\nเลขบิล '+bill.id+lbReceiptLink_(bill);
}
function lbSendSaleLine_(p,role){
 if(['boss','team'].indexOf(role)<0)throw Error('กรุณาเข้าสู่ระบบ');
 p.issueNo=posText_(p.issueNo,100);p.billId=posText_(p.billId,150);p.requestId=posText_(p.requestId,120);
 if(!p.issueNo||!/^SALE-[A-Za-z0-9-]+$/.test(p.billId)||! /^[A-Za-z0-9_-]{1,120}$/.test(p.requestId))throw Error('ข้อมูลบิลหรือเลขคำขอไม่ถูกต้อง');
 var lock=LockService.getScriptLock();lock.waitLock(25000);
 try{
  var events=lbEvents_(p.issueNo),request=lbRequestEvent_(p.requestId);
  if(request&&(request.type!=='SUMMARY'||request.issue!==p.issueNo||request.data.billId!==p.billId))throw Error('เลขคำขอซ้ำกับรายการอื่น');
  var bill=events.filter(function(e){return e.id===p.billId&&e.type==='SALE';})[0];if(!bill)throw Error('ไม่พบบิลขายในบูธที่เลือก');
  if(events.some(function(e){return e.type==='VOID'&&e.data.billId===bill.id;}))throw Error('บิลนี้ถูกยกเลิกแล้ว จึงส่งเข้า LINE ไม่ได้');
  var msg=request||events.filter(function(e){return e.type==='SUMMARY'&&e.data&&e.data.billId===bill.id;}).slice(-1)[0];
  if(!msg){var added=lbAppend_('SUMMARY',{requestId:p.requestId,issueNo:p.issueNo,staff:posText_(p.staff,80)},{notificationPolicy:'MANUAL_SUMMARY',billId:bill.id,manualText:lbManualSaleText_(bill,events)});msg={id:added.id,type:'SUMMARY',issue:p.issueNo,data:added.data,notify:'PENDING'};}
  if(msg.notify==='SENT')return {success:true,id:msg.id,billId:bill.id,duplicate:true,notificationStatus:'SENT'};
  try{lbDeliver_(msg.id);return {success:true,id:msg.id,billId:bill.id,notificationStatus:'SENT'};}
  catch(err){return {success:true,id:msg.id,billId:bill.id,notificationStatus:'PENDING',notificationPending:true,notificationError:String(err.message||err).slice(0,300)};}
 }finally{lock.releaseLock();}
}


/** V12.3 - Admin-managed POS promotions, independent of warehouse stock. */
var LB_PROMO_SHEET='LilbullePOS_Promotions';
function lbPromoSheet_(){var ss=lbSetup_();return posGetSheet_(ss,LB_PROMO_SHEET,['ID','Name','Price','ComponentsJSON','Active','Revision','UpdatedAt','Staff']);}
function lbPromotions_(){
 var sh=lbSetup_().getSheetByName(LB_PROMO_SHEET), rows=sh?posRows_(sh):[], overrides=Object.create(null);
 rows.forEach(function(r){
  var id=String(r[0]||''); if(!id)return;
  var lines;try{lines=JSON.parse(String(r[3]||'[]'));}catch(e){throw Error('โปรโมชั่น '+id+' มีรายการสินค้าที่อ่านไม่ได้');}
  overrides[id]={id:id,name:String(r[1]||''),price:Number(r[2]),components:lines,active:String(r[4]).toUpperCase()==='YES',revision:String(r[5]||'')};
 });
 var oldPrices=lbBundlePrices_();
 var seeds=LB_BUNDLE_DEFAULTS.map(function(b){var old=oldPrices.filter(function(x){return x.id===b.id;})[0];return {id:b.id,name:b.name,price:old?old.price:b.price,components:b.components,active:true,revision:''};});
 seeds.forEach(function(b){if(!overrides[b.id])overrides[b.id]=b;});
 return Object.keys(overrides).map(function(id){return overrides[id];}).sort(function(a,b){return a.name.localeCompare(b.name,'th');});
}
function lbPromotionSave_(p){
 var lock=LockService.getScriptLock();lock.waitLock(25000);
 try{
  p=p||{};
  var rawId=String(p.id||''),name=String(p.name||'').trim(),items=p.components,price=Number(p.price),active=p.active===true;
  if(!name||name.length>100||/[\r\n]/.test(name)||name.startsWith('='))throw Error('ชื่อโปรโมชั่นต้องมี 1–100 ตัวอักษร');
  if(!Number.isFinite(price)||price<=0||price>1000000||Math.abs(price*100-Math.round(price*100))>0.000001)throw Error('ราคาโปรโมชั่นไม่ถูกต้อง');
  if(!Array.isArray(items)||items.length<1||items.length>10)throw Error('ต้องเลือกสินค้า 1–10 รายการ');
  var catalog=lbCatalog_(),comb=Object.create(null),clean=[];
  items.forEach(function(it){
   var sku=String(it.sku||''),q=Number(it.qty);
   if(!catalog.some(function(c){return c.sku===sku;}))throw Error('ไม่พบสินค้า '+sku);
   if(!Number.isSafeInteger(q)||q<1||q>999)throw Error('จำนวนสินค้าในชุดไม่ถูกต้อง');
   if(comb[sku])throw Error('SKU ซ้ำในโปรโมชั่น กรุณารวมจำนวนก่อนบันทึก');comb[sku]=true;
   clean.push({sku:sku,qty:q});
  });
  if(rawId&&!/^[a-zA-Z0-9_-]{1,100}$/.test(rawId))throw Error('รหัสโปรโมชั่นไม่ถูกต้อง');
  if(Math.round(price*100)<clean.reduce(function(sum,item){return sum+item.qty;},0))throw Error('ราคาเซตต่ำเกินไปสำหรับจำนวนสินค้า');
  var createId=String(p.createId||'');
  if(createId&&!/^promo-[a-f0-9-]{36}$/.test(createId))throw Error('รหัสสร้างเซตไม่ถูกต้อง');
  var sh=lbPromoSheet_(),rows=posRows_(sh),idx=rows.findIndex(function(r){return String(r[0])===rawId;}),existing=lbPromotions_().filter(function(b){return b.id===rawId;})[0];
  if(rawId&&!existing)throw Error('ไม่พบโปรโมชั่นที่จะแก้');
  var current=idx>=0?String(rows[idx][5]||''):'';
  if(rawId && String(p.revision===undefined?'':p.revision)!==current)throw Error('มีคนแก้โปรโมชั่นจากเครื่องอื่นแล้ว กรุณารีเฟรชก่อนบันทึก');
  var id=rawId||createId||('promo-'+Utilities.getUuid()),revision=Utilities.getUuid();
  if(!rawId&&createId){
   var prior=rows.find(function(r){return String(r[0])===createId;});
   if(prior){
    if(String(prior[1])!==name||Number(prior[2])!==price||String(prior[3])!==JSON.stringify(clean)||
       String(prior[4])!==(active?'YES':'NO'))throw Error('คำขอสร้างเซตนี้เคยบันทึกแล้ว กรุณาเปิดรายการเซตใหม่');
    return {success:true,id:id,revision:String(prior[5])};
   }
  }
  var row=[id,name,Math.round(price*100)/100,JSON.stringify(clean),active?'YES':'NO',revision,new Date(),String(p.staff||'').replace(/^=/,"'=")];
  if(idx>=0)sh.getRange(idx+2,1,1,8).setValues([row]);else sh.appendRow(row);
  SpreadsheetApp.flush();return {success:true,id:id,revision:revision,promotions:lbPromotions_()};
 }finally{lock.releaseLock();}
}

// Legacy read contract is retained only for old clients during the coordinated rollout.
function lbLegacySnapshot_(issue){var events=lbEvents_(),issues={},ss=lbSetup_(),sh=ss.getSheetByName('EventIssue');if(sh)posRows_(sh).forEach(function(r){if(String(r[7])!=='ปิดแล้ว')issues[String(r[1])]={id:String(r[1]),name:String(r[2]),location:String(r[8]||'')};});var state=issue?lbState_(issue,events):null;if(state){state.lineSummaries=state.events.filter(function(e){return e.type==='SUMMARY';}).map(function(e){return {id:e.id,day:e.day,notify:e.notify,notifyError:e.error};});state.closes=state.events.filter(function(e){return e.type==='CLOSE';}).map(function(e){delete e.data.notificationText;return {id:e.id,day:e.day,staff:e.staff,data:e.data,notify:e.notify,notifyError:e.error};});delete state.events;state.sales.forEach(function(e){delete e.data.notificationText;});}return {version:'11.4.1',appVersion:LB_APP_VERSION,notificationPolicy:'MANUAL_SUMMARY',bundlePrices:lbBundlePrices_(),promotions:lbPromotions_(),warehouse:lbWarehouse_(),products:lbCatalog_(),booths:Object.keys(issues).map(function(k){return issues[k];}).reverse(),state:state,summary:state?lbSummary_(state,lbDay_()):null,pendingNotifications:events.filter(function(e){return lbShouldNotify_(e)&&e.notify.indexOf('PENDING')===0&&(!issue||e.issue===issue);}).length};}
function lbLegacyHistory_(p){var booths={};posRows_(lbSetup_().getSheetByName('EventIssue')).forEach(function(r){booths[String(r[1])]={id:String(r[1]),name:String(r[2])};});return lbHistoryRows_(lbEvents_(),Object.keys(booths).map(function(k){return booths[k];}),p);}
function lbLegacyImages_(p){var wanted=Array.isArray(p.skus)?p.skus.slice(0,20):[];return lbCatalog_().filter(function(x){return wanted.indexOf(x.sku)>=0;}).map(function(x){return {sku:x.sku,imageVersion:x.imageVersion,image:lbProductImage_(x.imageSource,x.sku)};});}


var LB_BOOTH_PROMO_SHEET = 'LilbullePOS_BoothPromotionPrices';

function lbRequirePromoBooth_(issue) {
 var sh = lbSetup_().getSheetByName('EventIssue');
 if (!issue || !sh || !lbRowsFor_(sh, 2, issue, 9).some(function(row) {
  return String(row[7]) !== 'ปิดแล้ว';
 })) throw Error('เลือกใบเบิกบูธที่ยังเปิดอยู่');
}

function lbBoothPromotions_(issue) {
 var sh = lbSetup_().getSheetByName(LB_BOOTH_PROMO_SHEET);
 var rows = sh && issue ? lbRowsFor_(sh, 1, issue, 6) : [];
 return lbPromotions_().map(function(promo) {
  var row = rows.find(function(r) { return String(r[1]) === promo.id; });
  var hasOverride = Boolean(row && row[2] !== '');
  return Object.assign({}, promo, {
   globalPrice: promo.price,
   price: hasOverride ? Number(row[2]) : promo.price,
   boothRevision: row ? String(row[3]) : '',
   hasOverride: hasOverride
  });
 });
}

function lbPromotionOptions_(issue) {
 if (issue) lbRequirePromoBooth_(issue);
 return {
  products: lbCatalog_().map(function(p) { return {sku:p.sku, name:p.name}; }),
  promotions: lbBoothPromotions_(issue || '')
 };
}

function lbBoothPromotionPriceSave_(p) {
 var issue = posText_(p.scopeIssue, 100);
 var lock = LockService.getScriptLock();
 lock.waitLock(25000);
 try {
  lbRequirePromoBooth_(issue);
  var promo = lbBoothPromotions_(issue).find(function(x) { return x.id === p.id && x.active; });
  if (!promo) throw Error('ไม่พบเซตที่เปิดขาย');
  if (promo.revision !== p.revision || promo.boothRevision !== p.boothRevision)
   throw Error('ราคาเซตมีการแก้ไข กรุณาเปิดรายการใหม่');
  var price = p.price === null ? '' : lbSaleCents_(p.price) / 100;
  if (price !== '' && Math.round(price * 100) < promo.components.reduce(function(n, c) { return n + Number(c.qty); }, 0))
   throw Error('ราคาเซตต่ำเกินไปสำหรับจำนวนสินค้า');
  var ss = lbSetup_();
  var sh = posGetSheet_(ss, LB_BOOTH_PROMO_SHEET, ['IssueNo','PromotionID','Price','Revision','UpdatedAt','Staff']);
  var match = sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, 1).createTextFinder(issue)
    .matchEntireCell(true).matchCase(true).useRegularExpression(false).findAll() : [];
  var target = match.map(function(cell) { return cell.getRow(); }).find(function(n) {
   return String(sh.getRange(n, 2).getValues()[0][0]) === promo.id;
  });
  var row = [issue, promo.id, price, Utilities.getUuid(), new Date(), String(p.staff || '').replace(/^=/, "'=")];
  if (target) sh.getRange(target, 1, 1, row.length).setValues([row]);
  else sh.appendRow(row);
  SpreadsheetApp.flush();
  return {success:true};
 } finally { lock.releaseLock(); }
}

function lbSaleCents_(price) {
 if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0 ||
     price > 1000000 || Math.abs(price * 100 - Math.round(price * 100)) > 0.000001)
  throw Error('ราคาต้องมากกว่า 0 และทศนิยมไม่เกินสองตำแหน่ง');
 return Math.round(price * 100);
}

function lbSaleDetails_(p, state) {
 if (!Array.isArray(p.saleLines) || !p.saleLines.length || p.saleLines.length > 30)
  throw Error('กรุณารีเฟรชเว็บให้เป็นรุ่นล่าสุดและเลือกสินค้า 1–30 รายการ');
 var catalog = lbCatalog_().filter(function(product) {
  return state.lots.some(function(lot) { return lot.sku === product.sku; });
 });
 var promos = p.saleLines.some(function(row) { return row && row.promotionId; }) ? lbBoothPromotions_(state.id) : [];
 var reason = posText_(p.priceReason, 250), orders = [], soldSets = [], adjustments = [], total = 0;
 var demand = Object.create(null);
 p.saleLines.forEach(function(row) {
  if (!row || typeof row !== 'object' || Boolean(row.sku) === Boolean(row.promotionId)) throw Error('รายการขายไม่ถูกต้อง');
  var set = row.promotionId && promos.find(function(promo) { return promo.id === row.promotionId && promo.active; });
  var product = !row.promotionId && catalog.find(function(item) { return item.sku === row.sku; });
  if (!set && !product) throw Error(row.promotionId ? 'เซตนี้ปิดขายแล้ว กรุณาจัดตะกร้าใหม่' : 'ไม่พบสินค้าในบูธนี้');
  var base = set ? set.price : product.price;
  if (typeof row.basePrice !== 'number' || row.basePrice !== base ||
      (set && (row.revision !== set.revision || row.boothRevision !== set.boothRevision)))
   throw Error('ราคาเซตหรือสินค้าเปลี่ยนแล้ว กรุณารีเฟรชและเพิ่มลงตะกร้าใหม่');
  var qty = lbQty_(row.qty, false);
  var amount = lbSaleCents_(row.price);
  if (amount !== Math.round(base * 100)) {
   if (reason.length < 5) throw Error('ระบุเหตุผลเมื่อปรับราคาขายอย่างน้อย 5 ตัวอักษร');
   adjustments.push({sku:product ? product.sku : '', promotionId:set ? set.id : '', basePrice:base,
                     price:amount / 100, qty:qty, staff:p.staff, reason:reason});
  }
  var components = set ? set.components : [{sku:product.sku, qty:1}];
  var units = components.reduce(function(sum, component) { return sum + Number(component.qty); }, 0);
  if (amount < units) throw Error('ราคาเซตต่ำเกินไปสำหรับจำนวนสินค้า');
  var unitPrice = Math.floor(amount / units), extra = amount % units;
  components.forEach(function(c) {
   var item = catalog.find(function(x) { return x.sku === c.sku; });
   if (!item) throw Error('มีสินค้าในเซตที่ไม่มีในบูธนี้');
   var n = lbQty_(c.qty, false), higher = Math.min(n, extra);
   extra -= higher;
   demand[c.sku] = (demand[c.sku] || 0) + n * qty;
   if (higher) orders.push({item:item, qty:higher * qty, cents:unitPrice + 1});
   if (n > higher) orders.push({item:item, qty:(n - higher) * qty, cents:unitPrice});
  });
  if (set) soldSets.push({id:set.id, name:set.name, qty:qty, price:amount / 100, components:components});
  total += qty * amount;
 });
 if (!Number.isSafeInteger(total) || p.totalCents !== total) throw Error('ยอดรับเงินไม่ตรงกับรายการ กรุณาตรวจตะกร้า');
 var lines = [];
 Object.keys(demand).forEach(function(sku) {
  var available = state.lots.filter(function(lot) { return lot.sku === sku; })
   .reduce(function(sum, lot) { return sum + lot.remaining; }, 0);
  if (demand[sku] > available) throw Error('สินค้าในบูธไม่พอ: ' + catalog.find(function(x) { return x.sku === sku; }).name);
 });
 orders.forEach(function(order) {
  var remaining = order.qty;
  state.lots.filter(function(lot) { return lot.sku === order.item.sku; })
   .sort(function(a, b) { return parseExpForSort(a.exp) - parseExpForSort(b.exp); })
   .forEach(function(lot) {
    var cut = Math.min(remaining, Math.max(0, lot.remaining));
    if (!cut) return;
    lines.push({key:lot.key, sku:lot.sku, exp:lot.exp, name:order.item.name, qty:cut, price:order.cents / 100});
    lot.remaining -= cut;
    remaining -= cut;
   });
  if (remaining) throw Error('จำนวนล็อตสินค้าไม่พอ กรุณารีเฟรชบูธ');
 });
 return {lines:lines, total:total / 100, payment:p.payment, note:posText_(p.note, 500),
         photoId:p.photoId || '', sets:soldSets, priceAdjustments:adjustments};
}
