/**
 * Google Apps Script Web App, запускается от владельца Google-аккаунта.
 * В Script Properties нужно задать REPORT_SHARED_SECRET.
 * Доступ к Web App: Anyone (только для прохождения запросов от Edge Function);
 * секрет никогда не публикуется в HTML. Документ виден только владельцу и
 * email, указанному в подтвержденном пользовательском сеансе Supabase.
 */
function doPost(e) {
  var out;
  try {
    var data = JSON.parse((e.postData && e.postData.contents) || '{}');
    var secret = PropertiesService.getScriptProperties().getProperty('REPORT_SHARED_SECRET');
    if (!secret || data.secret !== secret) throw new Error('not_authorized');
    if (!/^[0-9a-f-]{36}$/i.test(String(data.request_id || ''))) throw new Error('invalid_request_id');
    if (!/^\S+@\S+\.\S+$/.test(String(data.recipient_email || ''))) throw new Error('invalid_email');
    var lock = LockService.getScriptLock();
    if (!lock.tryLock(25000)) throw new Error('busy_retry');
    try {
      var props = PropertiesService.getScriptProperties();
      var key = 'report_' + data.request_id.replace(/-/g,'');
      var existing = props.getProperty(key);
      if (existing) {
        var old = DriveApp.getFileById(existing);
        old.addViewer(data.recipient_email);
        out = {ok:true,reused:true,url:'https://docs.google.com/document/d/'+existing+'/edit'};
      } else {
        // Никакой генерации случайных ответов: только данные сохраненных попыток.
        var doc = DocumentApp.create('Математический тренажер - персональный учебный отчет');
        var body = doc.getBody();
        body.appendParagraph('Персональный отчет об ошибках').setHeading(DocumentApp.ParagraphHeading.TITLE);
        body.appendParagraph('Сформирован: ' + String(data.generated_at).slice(0,10));
        body.appendParagraph('Основание: последние ' + data.sample_size + ' сохраненных ответов.');
        body.appendParagraph('Правильных ответов: ' + data.correct_count + ' из ' + data.sample_size + '.');
        body.appendParagraph('Статистика по темам').setHeading(DocumentApp.ParagraphHeading.HEADING2);
        (data.topics || []).forEach(function(t) {
          body.appendParagraph(t.topic + ': ' + t.correct + '/' + t.total + ' верно (' + t.accuracy + '%)');
        });
        body.appendParagraph('Рекомендации к повторению').setHeading(DocumentApp.ParagraphHeading.HEADING2);
        if ((data.suggestions || []).length) {
          body.appendParagraph('Рекомендуем начать с тем: ' + data.suggestions.join(', ') + '.');
        } else {
          body.appendParagraph('В последних ответах нет темы с точностью ниже 80%. Продолжайте тренировку.');
        }
        body.appendParagraph('Неправильные ответы и разборы').setHeading(DocumentApp.ParagraphHeading.HEADING2);
        if (!(data.errors || []).length) body.appendParagraph('В выбранном периоде неправильных ответов нет.');
        (data.errors || []).slice(0,20).forEach(function(a, i) {
          body.appendParagraph((i+1)+'. '+a.task_id+' / '+a.topic+' / '+a.level)
            .setHeading(DocumentApp.ParagraphHeading.HEADING3);
          body.appendParagraph(a.question);
          body.appendParagraph('Ваш ответ: '+a.answer);
          if (a.correct_answer !== null) body.appendParagraph('Правильный ответ: '+a.correct_answer);
          body.appendParagraph('Разбор: '+a.explanation);
        });
        body.appendParagraph('Отчет предназначен для учебной работы. Результаты основаны на последних ответах, а не на всей истории.');
        doc.saveAndClose();
        var file = DriveApp.getFileById(doc.getId());
        // Сохраняем ID сразу после создания, до выдачи доступа: защита от дублей.
        props.setProperty(key, doc.getId());
        file.addViewer(data.recipient_email);
        out = {ok:true,reused:false,url:doc.getUrl()};
      }
    } finally { lock.releaseLock(); }
  } catch(ex) {
    out = {ok:false,error:String(ex.message || ex)};
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}
