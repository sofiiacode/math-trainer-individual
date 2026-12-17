from pathlib import Path
from playwright.sync_api import sync_playwright
root=Path(__file__).parents[1]
checks=[]
def check(name,condition):
 checks.append((name,bool(condition)))
 print(('PASS' if condition else 'FAIL'),name)
html=(root/'Тест 2.html').read_text('utf-8')
with sync_playwright() as pw:
 browser=pw.chromium.launch(headless=True,executable_path='/usr/bin/chromium', args=['--no-sandbox'])
 page=browser.new_page(viewport={'width':390,'height':844})
 errors=[];page.on('pageerror',lambda e: errors.append(str(e)))
 page.set_content(html,wait_until='domcontentloaded')
 page.locator('#home-guest').click()
 page.locator('.topic').first.click(); page.locator('.levels button').first.click();page.locator('#start').click()
 check('progress on first task', 'Решено: 0' in page.locator('#progress-numbers').inner_text() and 'Осталось: 2' in page.locator('#progress-numbers').inner_text())
 first=page.locator('#exercise-text').inner_text()
 page.locator('#answer').fill('1');page.locator('#check').click();page.wait_for_timeout(260)
 check('first answer counted', 'Решено: 1' in page.locator('#progress-numbers').inner_text())
 check('next task shown after first',page.locator('#next-task').is_visible())
 page.locator('#next-task').click()
 second=page.locator('#exercise-text').inner_text()
 check('second distinct task',second!=first)
 page.locator('#answer').fill('0');page.locator('#check').click();page.wait_for_timeout(260)
 check('two answered, zero remaining','Решено: 2' in page.locator('#progress-numbers').inner_text() and 'Осталось: 0' in page.locator('#progress-numbers').inner_text())
 check('finish button visible',page.locator('#finish-run').is_visible() and not page.locator('#next-task').is_visible())
 page.locator('#finish-run').click()
 check('completion screen and stats',page.locator('#complete').is_visible() and page.locator('#complete-solved').inner_text()=='2')
 check('guest Docs unavailable and explained',not page.locator('#complete-doc-report').is_visible() and page.locator('#complete-guest-note').is_visible())
 check('no horizontal overflow',page.evaluate('document.documentElement.scrollWidth <= innerWidth'))
 page.screenshot(path=str(root/'tests/browser_training_complete.png'),full_page=True)
 page.locator('#complete-again').click()
 check('new training resets counters',page.locator('#choose').is_visible() and not page.locator('#training-progress').is_visible())
 check('no JS errors',len(errors)==0)
 page.close()
 # Simulate authenticated API and Google Docs integration, without calling real services.
 mock='''let qaCount=0;window.qaDocsBody=null;window.supabase={createClient:()=>({
    auth:{onAuthStateChange:()=>{},getSession:async()=>({data:{session:{user:{id:'qa1',email:'qa@example.com'}}},error:null})},
    rpc:(name,args)=>({abortSignal:async()=>({data: name==='trainer_is_admin' ? false : name==='trainer_issue' ?
       {id:'TR-'+(++qaCount),topic:args.p_topic,level:args.p_level,text:'Найдите 1+1',ticket:{id:'a'+qaCount}} :
       name==='trainer_response' ? args.p_action==='grade' ? {valid:true,correct:args.p_raw==='2',explanation:'1+1=2'} : {id:args.p_id+':answer',raw:args.p_raw,correct:args.p_raw==='2'} : null,error:null})}),
    functions:{invoke:async(n,arg)=>{window.qaDocsBody=arg.body;return {data:{status:'succeeded',url:'https://docs.google.com/document/d/QA-DOC-123/edit'},error:null}}}
  })};'''
 page=browser.new_page(viewport={'width':1280,'height':900})
 errors=[];page.on('pageerror',lambda e: errors.append(str(e)))
 page.set_content('<script>'+mock+'</script>'+html,wait_until='domcontentloaded');page.wait_for_timeout(200)
 check('exam section opens after login',page.locator('#exams').is_visible())
 check('other exams marked soon',page.locator('.exam-card:not(.available)').count()==2 and
   all(not button.is_enabled() for button in page.locator('.exam-card:not(.available) button').all()))
 page.locator('#exam-open').click()
 check('exam topics visible',page.locator('#exam-topics-step').is_visible() and
   not page.locator('#exam-build-plan').is_enabled())
 check('all supplied exam sections listed',page.locator('#exam-topic-list input').count()==41)
 page.locator('#exam-topic-list input').first.check();page.locator('#exam-build-plan').click()
 check('selected topic in plan',page.locator('.exam-plan-card').count()==1 and
   '0/3' in page.locator('.exam-plan-card').inner_text())
 page.locator('.exam-plan-card button').click()
 check('exam task is usable',page.locator('#exam-task-step').is_visible() and page.locator('#exam-check').is_enabled())
 page.locator('#exam-answer').fill('999');page.locator('#exam-check').click()
 check('wrong answer hides solution',page.locator('#exam-task-feedback').is_visible() and
   not page.locator('#exam-task-solution').is_visible() and '10' not in page.locator('#exam-task-feedback').inner_text())
 check('wrong answer emphasizes solution',page.locator('#exam-show-solution').get_attribute('class')=='primary' and
   page.locator('#exam-next-task').get_attribute('class')=='secondary')
 page.locator('#exam-next-task').click()
 check('next task has previous button',page.locator('#exam-task-position').inner_text()=='Задание 2 из 3' and
   page.locator('#exam-previous-task').is_enabled())
 page.locator('#exam-answer').fill('8')
 page.locator('#exam-previous-task').click()
 check('previous task keeps wrong result',page.locator('#exam-task-position').inner_text()=='Задание 1 из 3' and
   page.locator('#exam-task-feedback').is_visible() and not page.locator('#exam-answer-form').is_visible())
 page.locator('#exam-show-solution').click()
 check('solution opens by request',page.locator('#exam-task-solution').is_visible() and
   '10' in page.locator('#exam-task-solution').inner_text())
 page.locator('#exam-next-task').click()
 check('unfinished answer draft survives navigation',page.locator('#exam-answer').input_value()=='8')
 page.locator('#exam-check').click();page.locator('#exam-next-task').click()
 page.locator('#exam-answer').fill('10');page.locator('#exam-check').click()
 page.locator('#exam-next-task').click()
 check('last task opens answer review',page.locator('#exam-review-step').is_visible())
 page.locator('#exam-review-back').click()
 check('completed topic offers answer review',page.locator('.exam-plan-card button').inner_text()=='Посмотреть ответы')
 page.locator('.exam-plan-card button').click()
 check('review lists all three tasks',page.locator('#exam-review-step').is_visible() and
   page.locator('.exam-review-card').count()==3)
 check('review shows own and correct answers',page.locator('.exam-review-card').first.locator('dd').all_inner_texts()==['999','10'])
 check('review solutions start closed',all(not panel.is_visible() for panel in page.locator('.exam-review-card .exam-placeholder').all()))
 page.locator('.exam-review-card').first.locator('button').click()
 check('review opens only selected solution',page.locator('.exam-review-card').first.locator('.exam-placeholder').is_visible() and
   not page.locator('.exam-review-card').nth(1).locator('.exam-placeholder').is_visible())
 page.locator('#exam-review-back').click();page.locator('#exam-edit-topics').click()
 page.locator('#exam-select-all').click()
 check('all topics create 41 plan cards',page.locator('.exam-plan-card').count()==41)
 check('unavailable extra topics disabled',page.locator('.exam-plan-card button:disabled').count()==22)
 page.locator('#practice-link').click();page.locator('.topic').first.click();page.locator('.levels button').first.click();page.locator('#start').click();page.wait_for_timeout(80)
 for i in range(2):
  page.locator('#answer').fill('2' if i==0 else '0');page.locator('#check').click();page.wait_for_timeout(230)
  if i==0:page.locator('#next-task').click();page.wait_for_timeout(80)
 check('cloud completion works',page.locator('#finish-run').is_visible())
 page.locator('#finish-run').click()
 check('Docs button on completion visible',page.locator('#complete-doc-report').is_visible())
 page.locator('#complete-doc-report').click();page.wait_for_timeout(120)
 check('Google Docs link after confirmed create',page.locator('#complete-doc-link').is_visible())
 collected=page.evaluate('window.qaDocsBody')
 check('only current two saved events requested', len(collected.get('answer_event_ids',[]))==2 and all(x.endswith(':answer') for x in collected['answer_event_ids']))
 check('cloud no JS errors',len(errors)==0)
 page.screenshot(path=str(root/'tests/browser_training_docs_mock.png'),full_page=True)
 browser.close()
print('TOTAL',sum(ok for _,ok in checks),'/',len(checks))
if not all(ok for _,ok in checks): raise SystemExit(1)
