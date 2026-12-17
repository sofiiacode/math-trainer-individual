"""Copy the editable exam bank into the standalone HTML prototype."""

import json
import re
from pathlib import Path

root = Path(__file__).resolve().parents[1]
bank = json.loads((root / 'exam-bank.json').read_text('utf-8'))
payload = json.dumps(bank, ensure_ascii=False, separators=(',', ':'), sort_keys=True).replace('<', '\\u003c')
tag = f'<script id="exam-fixture" type="application/json">{payload}</script>'
html_path = root / 'Тест 2.html'
html = html_path.read_text('utf-8')
pattern = r'<script id="exam-fixture" type="application/json">.*?</script>'
if len(re.findall(pattern, html)) != 1:
    raise SystemExit('Expected exactly one embedded exam bank')
html_path.write_text(re.sub(pattern, lambda _: tag, html, count=1), 'utf-8')
print(f'Embedded {len(bank)} exam tasks')
