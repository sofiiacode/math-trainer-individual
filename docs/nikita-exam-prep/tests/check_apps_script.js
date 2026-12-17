const fs=require('fs');const vm=require('vm');const path=require('path');
const src=fs.readFileSync(path.join(__dirname,'../google-apps-script/Code.gs'),'utf8');
const store=new Map([['REPORT_SHARED_SECRET','unit-test-secret']]);
const files=new Map();let seq=0, invited=[];
const env={
 PropertiesService:{getScriptProperties:()=>({getProperty:k=>store.get(k),setProperty:(k,v)=>store.set(k,v)})},
 LockService:{getScriptLock:()=>({tryLock:()=>true,releaseLock:()=>{}})},
 DocumentApp:{ParagraphHeading:{TITLE:1,HEADING2:2,HEADING3:3},create:title=>{
  const id='TEST_'+(++seq);let paragraphs=[];
  files.set(id,{id,title,paragraphs,addViewer:(email)=>{invited.push(email)}});
  return {getBody:()=>({appendParagraph:t=>{paragraphs.push(t);return{setHeading:()=>{}}}}),saveAndClose:()=>{},getId:()=>id,getUrl:()=>`https://docs.google.com/document/d/${id}/edit`};
 }},
 DriveApp:{getFileById:id=>{if(!files.has(id))throw Error('missing');return files.get(id)}},
 ContentService:{MimeType:{JSON:'json'},createTextOutput:t=>({setMimeType:()=>({getContent:()=>t})})},
};
vm.createContext(env);vm.runInContext(src,env);
const payload={secret:'unit-test-secret',request_id:'28d3d8d0-a546-4a2d-bad3-37f4b003fa75',recipient_email:'qa@example.com',generated_at:'2026-12-14T12:00:00Z',sample_size:2,correct_count:1,topics:[{topic:'тригонометрия',correct:1,total:2,accuracy:50}],suggestions:['тригонометрия'],errors:[{task_id:'TR-03',topic:'тригонометрия',level:'средняя',question:'2*sin30*cos30',answer:'0.5',correct_answer:0.87,explanation:'0.87'}]};
const run=x=>JSON.parse(env.doPost({postData:{contents:JSON.stringify(x)}}).getContent());
const a=run(payload), b=run(payload), unauthorized=run({...payload,secret:'wrong'});
const tests=[['create document',a.ok && /docs.google.com/.test(a.url)],['same request one document',seq===1 && b.reused && b.url===a.url],['protect secret',unauthorized.ok===false],['viewer invited',invited.includes('qa@example.com')],['actual report text',files.get('TEST_1').paragraphs.some(t=>t.includes('TR-03'))]];
for(const [title,ok] of tests)console.log(ok?'PASS':'FAIL',title);
console.log('RESULT',tests.filter(x=>x[1]).length,'/',tests.length);
if(tests.some(x=>!x[1]))process.exit(1);
