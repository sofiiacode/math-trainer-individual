import json, re, pathlib, subprocess, shutil
root=pathlib.Path(__file__).parents[1]
html=(root/'Тест 2.html').read_text('utf-8')
exam_bank=json.loads((root/'exam-bank.json').read_text('utf-8'))
embedded_bank=json.loads(re.search(r'<script id="exam-fixture" type="application/json">(.*?)</script>',html).group(1))
checks={
 'user report button': 'id="create-doc-report"' in html,
 'report access only in history': html.find('id="report-panel"')>html.find('id="history-page"'),
 'functions invoke': "functions.invoke('trainer-google-report'" in html,
 'stable retry id': 'if (!reportRequestId) reportRequestId = uid()' in html,
 'guest access blocked': 'guestMode) return' in html,
 'no Google secret in HTML': 'GOOGLE_APPS_SCRIPT_SECRET' not in html and 'REPORT_SHARED_SECRET' not in html,
 'three topics': all(t in html for t in ('тригонометрия','логарифмы','текстовые задачи')),
 'metrics preserved': all(t in html for t in ('topic-metrics','daily-metrics','loss-metrics','duration-metrics')),
 '18 spreadsheet tasks': len(json.loads((root/'supabase/functions/trainer-google-report/task-bank.json').read_text('utf-8')))==18,
 'TR-03 answer correct': json.loads((root/'supabase/functions/trainer-google-report/task-bank.json').read_text('utf-8'))['TR-03']['answer']==0.87,
 'SQL row-level security': 'enable row level security' in (root/'supabase/migrations/004_google_reports.sql').read_text(),
 'Apps Script restricts viewer': 'file.addViewer(data.recipient_email)' in (root/'google-apps-script/Code.gs').read_text(),
 'exam bank embedded exactly': exam_bank==embedded_bank,
 'exam tasks complete': all(all(key in task and task[key] not in ('',None) for key in ('id','topicId','text','answer','explanation')) for task in exam_bank),
 'exam task ids unique': len({task['id'] for task in exam_bank})==len(exam_bank),
 'three tasks per main exam topic': len(exam_bank)==57 and len({task['topicId'] for task in exam_bank})==19 and all(sum(task['topicId']==f'main-{topic}' for task in exam_bank)==3 for topic in range(1,20)),
 'solution hidden until click': 'id="exam-task-solution" hidden' in html and "$('exam-show-solution').onclick" in html,
}
js=re.findall(r'<script(?:\s[^>]*)?>([\s\S]*?)</script>',html)[-1]
node_path=shutil.which('node') or str(pathlib.Path.home()/'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node')
node=subprocess.run([node_path,'--check','--input-type=commonjs'],input=js,text=True,capture_output=True)
checks['JS parse']=node.returncode==0
if node.returncode: print(node.stderr)
for name,ok in checks.items(): print(('PASS' if ok else 'FAIL'),name)
print('TOTAL',sum(checks.values()),'/',len(checks))
if not all(checks.values()): raise SystemExit(1)
