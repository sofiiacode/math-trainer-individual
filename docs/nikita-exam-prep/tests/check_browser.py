from pathlib import Path
from playwright.sync_api import sync_playwright
root=Path(__file__).parents[1]
checks=[]
def check(name, cond):
 checks.append((name,bool(cond)))
 print(('PASS' if cond else 'FAIL'), name)
with sync_playwright() as p:
 browser=p.chromium.launch(headless=True,executable_path='/usr/bin/chromium', args=['--no-sandbox'])
 # Guest mode on actual HTML, no network needed for login.
 page=browser.new_page(viewport={'width':390,'height':844})
 page.set_content((root/'Тест 2.html').read_text('utf-8'),wait_until='domcontentloaded')
 page.locator('#home-guest').click()
 check('guest selection visible',page.locator('#choose').is_visible())
 page.locator('.topic').first.click(); page.locator('.levels button').first.click(); page.locator('#start').click()
 check('guest question shown',page.locator('#exercise').is_visible())
 page.locator('#answer').fill('1');page.locator('#check').click();page.wait_for_timeout(350)
 check('guest answer verified',page.locator('#result').is_visible())
 check('guest cannot open report',not page.locator('#history-page').is_visible())
 check('mobile no horizontal overflow',page.evaluate('document.documentElement.scrollWidth <= window.innerWidth'))
 page.close()
 # Isolated Supabase mock: verifies UI wiring, NOT live credentials or Docs.
 mock='''window.supabase={createClient:()=>({
    auth:{onAuthStateChange:()=>{},getSession:async()=>({data:{session:{user:{id:'u1',email:'qa@example.com'}}},error:null})},
    rpc:(name,args)=>({abortSignal:async()=>({data:name==='trainer_is_admin'?false:name==='trainer_history_panel'?{rows:[],summary:[]}:null,error:null})}),
    functions:{invoke:async()=>({data:{status:'succeeded',url:'https://docs.google.com/document/d/TEST_doc_123/edit'},error:null})}
  })};'''
 page=browser.new_page(viewport={'width':1280,'height':900})
 page.add_init_script(mock)
 page.set_content('<script>'+mock+'</script>'+(root/'Тест 2.html').read_text('utf-8'),wait_until='domcontentloaded')
 page.wait_for_timeout(300)
 page.locator('#history-link').click();page.wait_for_timeout(350)
 check('mock authenticated history visible',page.locator('#history-page').is_visible())
 check('create button visible',page.locator('#create-doc-report').is_visible())
 page.locator('#create-doc-report').click()
 page.wait_for_timeout(250)
 check('mock Docs result link rendered',page.locator('#doc-report-link').is_visible())
 check('correct Google Doc URL',page.locator('#doc-report-link').get_attribute('href')=='https://docs.google.com/document/d/TEST_doc_123/edit')
 page.screenshot(path=str(root/'tests/browser_mock_history.png'),full_page=True)
 browser.close()
print('RESULT',sum(ok for _,ok in checks),'/',len(checks))
if not all(ok for _,ok in checks): raise SystemExit(1)
