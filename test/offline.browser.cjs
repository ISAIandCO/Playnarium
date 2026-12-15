'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { chromium, firefox } = require('playwright-core');
const Export = require('../src/export.js');
const Model = require('../src/model.js');

const executablePath = process.env.PLAYNARIUM_BROWSER_EXECUTABLE;
const browserType = process.env.PLAYNARIUM_BROWSER === 'firefox' ? firefox : chromium;
const editorUrl = pathToFileURL(path.join(__dirname, '../dist/Playnarium.html')).href;

async function chooseFile(page, label, file) {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: label, exact: true }).click()]);
  await chooser.setFiles(file);
}
async function downloaded(page, label, target) {
  const [item] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: label, exact: true }).click()]);
  await item.saveAs(target);
  return item;
}

async function openPhishing(page) {
  await page.goto(editorUrl);
  await page.getByRole('button', { name: 'Шаблоны', exact: true }).click();
  await page.locator('.template-card').filter({ has: page.getByRole('heading', { name: 'Фишинг', exact: true }) })
    .getByRole('button', { name: 'Открыть шаблон' }).click();
}

async function addBlock(page, type) {
  await page.locator('.type-menu > summary').click();
  await page.locator('.type-menu').getByRole('button', { name: type, exact: true }).click();
}

test('файловый редактор и плейбук работают в офлайн-браузере', { timeout: 45000 }, async t => {
  const browser = await browserType.launch({ ...(executablePath && { executablePath }) });
  t.after(() => browser.close());
  const context = await browser.newContext({ offline: true, acceptDownloads: true, colorScheme: 'light', viewport: { width: 1520, height: 900 } });
  const network = [];
  context.on('request', request => { if (/^https?:/.test(request.url())) network.push(request.url()); });
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'playnarium-test-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(editorUrl);
  await page.getByRole('heading', { name: 'Новый плейбук', exact: true }).waitFor();
  const icon = await page.locator('link[rel="icon"]').getAttribute('href');
  assert.match(icon, /^data:image\/png;base64,/);
  const theme = page.getByLabel('Тема', { exact: true });
  assert.equal(await theme.inputValue(), 'auto');
  const lightBackground = await page.locator('body').evaluate(body => getComputedStyle(body).backgroundColor);
  await page.emulateMedia({ colorScheme: 'dark' });
  const darkBackground = await page.locator('body').evaluate(body => getComputedStyle(body).backgroundColor);
  assert.notEqual(darkBackground, lightBackground);
  await theme.selectOption('light');
  assert.equal(await page.locator('body').evaluate(body => getComputedStyle(body).backgroundColor), lightBackground);
  await page.reload();
  assert.equal(await theme.inputValue(), 'light');
  await theme.selectOption('dark');
  assert.equal(await page.locator('body').evaluate(body => getComputedStyle(body).backgroundColor), darkBackground);
  assert.equal(await page.locator('.graph-node').count(), 0);
  await page.getByRole('button', { name: 'Шаблоны', exact: true }).click();
  assert.equal(await page.locator('.template-card').count(), 15);
  await page.locator('.topbar').getByRole('button', { name: 'ATT&CK', exact: true }).click();
  const editorLanguage = page.getByRole('group', { name: 'Язык материалов MITRE' });
  assert.equal(await editorLanguage.getByRole('button', { name: 'RU', exact: true }).getAttribute('aria-pressed'), 'true');
  await page.getByRole('searchbox', { name: 'Поиск по ATT&CK' }).fill('Обнаружение общих сетевых ресурсов');
  const shares = page.locator('.catalog-row').filter({ hasText: 'T1135' });
  await shares.locator('summary').click();
  assert.match(await shares.locator('summary').innerText(), /Обнаружение общих сетевых ресурсов/);
  await editorLanguage.getByRole('button', { name: 'US', exact: true }).click();
  assert.match(await shares.locator('summary').innerText(), /Network Share Discovery/);
  const description = shares.locator('p.mitre-us');
  assert.doesNotMatch(await description.innerText(), /<code>|\(Citation:|\]\(https:/);
  await description.locator('code').filter({ hasText: 'net share' }).waitFor();
  assert.equal(await description.getByRole('link', { name: 'Net', exact: true }).getAttribute('href'), 'https://attack.mitre.org/software/S0039');
  await editorLanguage.getByRole('button', { name: 'RU', exact: true }).click();
  await page.getByRole('searchbox', { name: 'Поиск по ATT&CK' }).fill('T1059.001');
  await page.locator('.catalog-row summary').filter({ hasText: 'PowerShell' }).waitFor();
  await page.getByRole('button', { name: 'Редактор', exact: true }).click();
  await page.getByRole('button', { name: 'Новый', exact: true }).click();
  await page.getByRole('heading', { name: 'Новый плейбук', exact: true }).waitFor();
  await addBlock(page, 'Действие');
  await page.getByLabel('Название блока').fill('Первичный триаж');
  await page.getByLabel('Инструкция', { exact: true }).fill('Проверка источников для <алерт>');
  await page.locator('.inspector').getByRole('button', { name: 'ATT&CK', exact: true }).click();
  await page.getByRole('button', { name: 'Добавить из справочника' }).click();
  await page.getByRole('searchbox', { name: 'Поиск по ATT&CK' }).fill('T1110.001');
  await page.getByRole('button', { name: 'Привязать T1110.001', exact: true }).click();
  await page.getByRole('button', { name: 'Подобрать защитные меры' }).click();
  assert.doesNotMatch(await page.locator('dialog .catalog-list').innerText(), /\bfalse\b/);
  await page.getByRole('button', { name: 'Добавить M1027', exact: true }).click();
  await page.getByRole('button', { name: 'Добавить M1032', exact: true }).click();
  await page.getByRole('searchbox', { name: 'Поиск защитных мер' }).fill('D3-MFA');
  await page.getByRole('button', { name: 'Добавить D3-MFA', exact: true }).click();
  await page.getByRole('button', { name: 'Закрыть', exact: true }).click();
  await page.getByRole('button', { name: 'Содержание', exact: true }).click();
  await page.getByLabel('Подпись', { exact: true }).last().fill('D3-MFA · согласовать с группой IAM');
  await page.getByRole('button', { name: 'Свойства', exact: true }).click();
  await page.getByLabel('Название', { exact: true }).fill('Офлайн-триаж');
  await page.getByRole('button', { name: 'Закрыть', exact: true }).click();
  await addBlock(page, 'Итог');
  await page.getByLabel('Название блока').fill('Зафиксировать результат');
  await page.getByLabel('Инструкция', { exact: true }).fill('Передать отчёт');
  await page.getByLabel('Критичность', { exact: true }).selectOption('critical');
  await page.locator('.step-list button').filter({ hasText: 'Первичный триаж' }).click();
  await page.getByRole('button', { name: 'Переходы', exact: true }).click();
  await page.getByRole('button', { name: 'Добавить переход', exact: true }).click();
  await page.getByLabel('Цель перехода').selectOption({ label: 'Зафиксировать результат' });
  await page.getByRole('button', { name: 'Проверить', exact: true }).click();
  await page.getByText('Ошибок и предупреждений нет.', { exact: false }).waitFor();
  await page.getByRole('button', { name: 'Предпросмотр', exact: true }).click();
  const preview = page.frameLocator('iframe');
  await preview.getByRole('heading', { name: 'Офлайн-триаж' }).waitFor();
  const previewTheme = preview.getByLabel('Тема', { exact: true });
  assert.equal(await previewTheme.inputValue(), 'dark');
  await previewTheme.selectOption('light');
  assert.equal(await previewTheme.inputValue(), 'light');
  await preview.getByRole('tab', { name: 'Схема', exact: true }).click();
  await preview.getByRole('button', { name: 'Первичный триаж · Текущий этап' }).waitFor();
  assert.equal(await preview.locator('.diagram-wires .wire').count(), 1);
  await page.getByRole('button', { name: 'Закрыть', exact: true }).click();
  const html = path.join(dir, 'triage.html');
  const exportFile = await downloaded(page, 'Экспорт HTML', html);
  assert.equal(exportFile.suggestedFilename(), 'Офлайн-триаж.html');
  const original = Export.importProject(await fs.readFile(html, 'utf8'));
  assert.equal(original.title, 'Офлайн-триаж');
  assert.equal(original.nodes[0].materials.find(material => material.title.startsWith('D3-MFA')).url,
    'https://d3fend.mitre.org/technique/d3f:Multi-factorAuthentication/');
  const source = path.join(dir, 'source.json');
  await downloaded(page, 'Сохранить JSON', source);
  assert.deepEqual(JSON.parse(await fs.readFile(source, 'utf8')), original);

  const run = await context.newPage();
  run.on('pageerror', error => errors.push(error.message));
  await run.goto(pathToFileURL(html).href);
  assert.equal(await run.evaluate(() => document.contentType), 'text/html');
  assert.equal(await run.locator('link[rel="icon"]').getAttribute('href'), icon);
  await run.getByRole('heading', { name: 'Первичный триаж' }).waitFor();
  const measures = run.locator('.defense-list');
  assert.equal(await measures.evaluate(element => element.open), false);
  await measures.locator(':scope > summary').click();
  const mfa = measures.locator('summary').filter({ hasText: 'M1032' });
  const custom = measures.locator('summary').filter({ hasText: 'D3-MFA · согласовать с группой IAM' });
  assert.match(await mfa.innerText(), /Многофакторная аутентификация/);
  assert.equal(await mfa.locator('..').evaluate(element => element.open), false);
  await mfa.click();
  await custom.click();
  assert.equal(await run.getByRole('link', { name: 'Источник ↗', exact: true }).count(), 2);
  const passwords = measures.locator('.defense-entry').filter({ hasText: 'M1027' });
  await passwords.locator('summary').click();
  const russian = await passwords.locator('.mitre-prose.mitre-ru').innerText();
  assert.match(russian, /Pwned Passwords сервиса Have I Been Pwned/);
  assert.match(russian, /списком запрещённых паролей, составленным по требованиям NIST/);
  assert.doesNotMatch(russian, /шпон|ч[её]рн[а-яё]* спис[а-яё]* NIST/iu);
  assert.equal(await passwords.getByRole('link', { name: 'Pwned Passwords', exact: true }).getAttribute('href'), 'https://haveibeenpwned.com/Passwords');
  await run.getByLabel('Наблюдения и комментарии').fill('Язык не сбрасывает заметки');
  const runTheme = run.getByLabel('Тема', { exact: true });
  await runTheme.selectOption('dark');
  const severity = run.getByLabel('Критичность по оценке аналитика');
  for (const mode of ['dark', 'light']) {
    await runTheme.selectOption(mode);
    const palette = new Set();
    for (const level of ['info', 'low', 'medium', 'high', 'critical']) {
      await severity.selectOption(level);
      palette.add(await severity.evaluate(select => getComputedStyle(select).backgroundColor));
    }
    assert.equal(palette.size, 5);
  }
  const runLanguage = run.getByRole('group', { name: 'Язык материалов MITRE' });
  await runLanguage.getByRole('button', { name: 'US', exact: true }).click();
  assert.match(await passwords.locator('.mitre-prose.mitre-us').innerText(), /Have I Been Pwned/);
  assert.match(await mfa.innerText(), /Multi-factor Authentication/);
  assert.match(await custom.innerText(), /согласовать с группой IAM/);
  assert.equal(await mfa.locator('..').evaluate(element => element.open), true);
  assert.equal(await run.getByLabel('Наблюдения и комментарии').inputValue(), 'Язык не сбрасывает заметки');
  await run.getByLabel('Инцидент / тикет').fill('SOC-01');
  await run.getByLabel('Критичность по оценке аналитика').selectOption('high');
  await run.getByLabel('Наблюдения и комментарии').fill('Проверено. <img src="https://example.org/observe">');
  await run.getByRole('button', { name: 'Продолжить', exact: true }).click();
  await run.getByRole('heading', { name: 'Зафиксировать результат', exact: true }).waitFor();
  assert.equal(await run.locator('.run-outcome .severity-badge').getAttribute('data-severity'), 'critical');
  assert.equal(await runTheme.inputValue(), 'light');
  await run.getByRole('button', { name: 'Назад', exact: true }).click();
  assert.match(await run.getByLabel('Наблюдения и комментарии').inputValue(), /^Проверено/);
  await run.getByRole('button', { name: 'Продолжить', exact: true }).click();
  await run.getByRole('button', { name: 'Зафиксировать итог', exact: true }).click();
  await run.getByText('Состояние и отчёт', { exact: true }).click();
  const state = path.join(dir, 'state.json');
  await downloaded(run, 'Сохранить состояние', state);
  const report = path.join(dir, 'report.json');
  await downloaded(run, 'Отчёт JSON', report);
  const result = JSON.parse(await fs.readFile(report, 'utf8'));
  assert.equal(result.incident, 'SOC-01');
  assert.equal(result.outcome.recorded, true);
  assert.equal(result.severity, 'Высокая');
  assert.match(result.steps[0].note, /Проверено/);
  await run.reload();
  await run.getByText('Состояние и отчёт', { exact: true }).click();
  await chooseFile(run, 'Загрузить состояние', state);
  await run.waitForFunction(() => document.querySelector('.run-meta input').value === 'SOC-01');
  await run.getByRole('tab', { name: 'Схема', exact: true }).click();
  await run.getByRole('button', { name: 'Зафиксировать результат · Текущий итог' }).waitFor();
  assert.doesNotMatch(await run.locator('.diagram-info').innerText(), /\bfalse\b/);
  assert.match(await run.locator('.diagram-info .severity-badge').innerText(), /Критическая/);
  assert.equal(await run.locator('.diagram-wires .wire.taken').count(), 1);

  await chooseFile(page, 'Открыть JSON / HTML', html);
  await page.getByText('Плейбук открыт для редактирования.').waitFor();
  assert.equal(await page.getByLabel('Инструкция', { exact: true }).inputValue(), 'Проверка источников для <алерт>');
  await page.getByLabel('Название блока', { exact: true }).fill('Новая редакция блока');
  const edited = path.join(dir, 'edited.html');
  await downloaded(page, 'Экспорт HTML', edited);
  assert.equal(Export.importProject(await fs.readFile(edited, 'utf8')).nodes[0].title, 'Новая редакция блока');
  assert.deepEqual(network, []);
  assert.deepEqual(errors, []);
});

test('ветки шаблона различаются и могут быть пересмотрены без сети', { timeout: 35000 }, async t => {
  const browser = await browserType.launch({ ...(executablePath && { executablePath }) });
  t.after(() => browser.close());
  const context = await browser.newContext({ offline: true, acceptDownloads: true });
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'playnarium-branches-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const editor = await context.newPage();
  await openPhishing(editor);
  const html = path.join(dir, 'phishing.html');
  await downloaded(editor, 'Экспорт HTML', html);
  const run = await context.newPage();
  await run.goto(pathToFileURL(html).href);
  const advance = () => run.getByRole('button', { name: 'Продолжить', exact: true }).click();
  const passTab = run.getByRole('tab', { name: 'Прохождение', exact: true });
  const graphTab = run.getByRole('tab', { name: 'Схема', exact: true });
  const diagram = run.getByRole('tabpanel', { name: 'Схема' });
  await advance();
  await run.getByRole('radio', { name: 'Да, срочные признаки наблюдаются' }).check();
  await run.getByText('Далее: Уведомить P1/P2 по местной матрице').waitFor();
  await passTab.press('ArrowRight');
  assert.equal(await graphTab.getAttribute('aria-selected'), 'true');
  assert.equal(await diagram.locator('.wire.taken').count(), 1);
  assert.equal(await diagram.locator('.wire-label.next').textContent(), 'Срочно');
  assert.equal(await diagram.locator('.diagram-node').count(), 10);
  await diagram.getByRole('button', { name: 'Завершить как легитимное событие · Итог' }).click();
  await diagram.getByRole('heading', { name: 'Завершить как легитимное событие' }).waitFor();
  await diagram.getByRole('button', { name: 'К текущему этапу' }).click();
  await diagram.getByRole('heading', { name: 'Есть признаки срочного воздействия?' }).waitFor();
  await graphTab.press('ArrowLeft');
  assert.equal(await run.getByRole('radio', { name: 'Да, срочные признаки наблюдаются' }).isChecked(), true);
  await advance();
  await run.getByRole('heading', { name: 'Уведомить P1/P2 по местной матрице' }).waitFor();
  await run.getByRole('button', { name: 'Назад', exact: true }).click();
  await run.getByRole('radio', { name: 'Нет подтверждённых срочных признаков' }).check();
  await advance();
  await run.getByRole('heading', { name: 'Собрать и сопоставить данные' }).waitFor();
  await run.getByRole('checkbox', { name: /Получите исходник EML/ }).check();
  await advance();
  await advance();
  await run.getByRole('radio', { name: 'Подтверждено легитимное объяснение' }).check();
  await advance();
  await run.getByRole('heading', { name: 'Завершить как легитимное событие' }).waitFor();
  assert.equal(await run.locator('.run-history li').filter({ hasText: 'Уведомить P1/P2' }).count(), 0);
  await graphTab.click();
  assert.equal(await diagram.locator('.wire-label.taken').filter({ hasText: 'Срочно' }).count(), 0);
  assert.equal(await diagram.locator('.wire-label.taken').filter({ hasText: 'К проверкам' }).count(), 1);
  assert.equal(await diagram.locator('.wire-label.taken').filter({ hasText: 'Легитимно' }).count(), 1);
});

test('граф панорамируется мышью и клавишами, а колёсико масштабирует вокруг курсора', { timeout: 35000 }, async t => {
  const browser = await browserType.launch({ ...(executablePath && { executablePath }) });
  t.after(() => browser.close());
  const context = await browser.newContext({ offline: true, acceptDownloads: true, viewport: { width: 1440, height: 900 } });
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'playnarium-pan-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));

  async function matrix(viewport) {
    return viewport.evaluate(el => {
      const m = new DOMMatrixReadOnly(getComputedStyle(el.firstElementChild).transform);
      return { x: m.e, y: m.f, zoom: m.a };
    });
  }

  async function verifyNavigation(page) {
    const viewport = page.locator('.graph-viewport');
    const box = await viewport.boundingBox();
    const start = await matrix(viewport);
    const x = box.x + 42;
    const y = box.y + box.height - 36;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 92, y - 61, { steps: 5 });
    await page.mouse.up();
    let moved = await matrix(viewport);
    assert.ok(Math.abs(moved.x - start.x - 92) < 2);
    assert.ok(Math.abs(moved.y - start.y + 61) < 2);

    await viewport.press('ArrowRight');
    moved = await matrix(viewport);
    assert.ok(Math.abs(moved.x - start.x - 44) < 2);
    const point = await viewport.evaluate((el, point) => ({ x: point.x - el.getBoundingClientRect().left - el.clientLeft,
      y: point.y - el.getBoundingClientRect().top - el.clientTop }), { x, y });
    await page.mouse.move(x, y);
    await page.mouse.wheel(0, -120);
    await page.waitForFunction(zoom => new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.graph-canvas')).transform).a > zoom, moved.zoom);
    const zoomed = await matrix(viewport);
    const ratio = zoomed.zoom / moved.zoom;
    assert.ok(Math.abs(zoomed.x - point.x - (moved.x - point.x) * ratio) < 2);
    assert.ok(Math.abs(zoomed.y - point.y - (moved.y - point.y) * ratio) < 2);

    await page.getByRole('button', { name: 'По ширине', exact: true }).click();
    const fit = await matrix(viewport);
    assert.equal(fit.x, 0);
    assert.equal(fit.y, 0);
  }

  const editor = await context.newPage();
  await openPhishing(editor);
  await verifyNavigation(editor);

  await editor.locator('.step-list button').first().click();
  const element = editor.locator('.graph-node').first();
  const box = await element.boundingBox();
  const before = await matrix(editor.locator('.graph-viewport'));
  const originalLeft = await element.evaluate(el => el.offsetLeft);
  await editor.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await editor.mouse.down();
  await editor.mouse.move(box.x + box.width / 2 + 45, box.y + box.height / 2, { steps: 4 });
  await editor.mouse.up();
  assert.ok(Math.abs(await element.evaluate(el => el.offsetLeft) - originalLeft - 45 / before.zoom) < 4);
  assert.deepEqual(await matrix(editor.locator('.graph-viewport')), before);

  const html = path.join(dir, 'graph.html');
  await downloaded(editor, 'Экспорт HTML', html);
  const run = await context.newPage();
  await run.goto(pathToFileURL(html).href);
  await run.getByRole('tab', { name: 'Схема' }).click();
  await verifyNavigation(run);
  await run.getByRole('button', { name: 'К текущему этапу' }).click();
  const viewport = await run.locator('.graph-viewport').boundingBox();
  const current = await run.locator('.diagram-node.current').boundingBox();
  assert.ok(Math.abs(current.x + current.width / 2 - viewport.x - viewport.width / 2) < 2);
});

test('пустой запуск, восстановление черновика, длинные заголовки и меню графа', { timeout: 35000 }, async t => {
  const browser = await browserType.launch({ ...(executablePath && { executablePath }) });
  t.after(() => browser.close());
  const context = await browser.newContext({ offline: true, acceptDownloads: true, viewport: { width: 1440, height: 900 } });
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'playnarium-cards-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const editor = await context.newPage();
  await editor.goto(editorUrl);
  const nodes = editor.locator('.graph-node');
  const menu = editor.getByRole('menu', { name: 'Меню схемы Playnarium' });
  assert.equal(await nodes.count(), 0);
  await editor.getByRole('region', { name: 'Схема сценария' }).click({ button: 'right', position: { x: 52, y: 64 } });
  await menu.getByRole('menuitem', { name: 'Добавить · Действие' }).click();
  assert.equal(await nodes.count(), 1);
  const first = nodes.first();
  const original = await first.evaluate(card => card.offsetHeight);
  const title = ('ОченьПодробноеНазваниеЭтапаБезПробелов').repeat(5).slice(0, 180);
  await editor.getByLabel('Название блока').fill(title);
  await editor.getByLabel('Инструкция').fill('Выполнить проверку');
  await first.click({ button: 'right' });
  assert.equal(await menu.getByRole('menuitem', { name: 'Копировать блок' }).count(), 1);
  await editor.getByLabel('Название блока').dispatchEvent('scroll');
  assert.equal(await menu.count(), 1);
  await menu.getByRole('menuitem', { name: 'Свойства блока' }).press('Escape');
  assert.equal(await menu.count(), 0);
  await first.press('Shift+F10');
  await menu.getByRole('menuitem', { name: 'Свойства блока' }).waitFor();
  await menu.getByRole('menuitem', { name: 'Свойства блока' }).press('Escape');

  await addBlock(editor, 'Итог');
  await editor.getByLabel('Инструкция').fill('Зафиксировать итог');
  await editor.locator('.step-list button').first().click();
  await editor.getByRole('button', { name: 'Переходы', exact: true }).click();
  await editor.getByRole('button', { name: 'Добавить переход', exact: true }).click();
  await editor.getByLabel('Цель перехода').selectOption({ label: 'Итог' });
  await editor.reload();
  await nodes.first().waitFor();
  assert.notEqual(await editor.getByLabel('Цель перехода').inputValue(), '');
  await editor.getByRole('button', { name: 'Содержание', exact: true }).click();
  assert.equal(await nodes.count(), 2);
  assert.equal(await editor.getByLabel('Название блока').inputValue(), title);

  async function checkCard(card) {
    const metrics = await card.evaluate(element => {
      const title = element.querySelector('strong');
      const footer = element.querySelector('.node-footer');
      const wire = element.parentElement.querySelector('.wire');
      return { height: element.offsetHeight, titleHeight: title.clientHeight, titleContent: title.scrollHeight,
        titleWidth: title.clientWidth, titleContentWidth: title.scrollWidth,
        titleBottom: title.getBoundingClientRect().bottom, footerTop: footer.getBoundingClientRect().top,
        expectedY: element.offsetTop + element.offsetHeight / 2, wireY: wire.getPointAtLength(0).y };
    });
    assert.ok(metrics.height > original);
    assert.ok(metrics.titleContent - metrics.titleHeight <= 1);
    assert.equal(metrics.titleWidth, metrics.titleContentWidth);
    assert.ok(metrics.titleBottom <= metrics.footerTop);
    assert.equal(metrics.wireY, metrics.expectedY);
  }

  await checkCard(first);
  const html = path.join(dir, 'cards.html');
  await downloaded(editor, 'Экспорт HTML', html);
  const run = await context.newPage();
  await run.goto(pathToFileURL(html).href);
  await run.getByRole('tab', { name: 'Схема' }).click();
  await checkCard(run.locator('.diagram-node.current'));
  await run.locator('.diagram-node').last().click({ button: 'right' });
  await run.getByRole('menuitem', { name: 'Показать блок' }).click();
  await run.locator('.diagram-info').getByRole('heading', { name: 'Итог', exact: true }).waitFor();
  assert.equal(await run.locator('.diagram-node.current strong').textContent(), title);
});

test('переходы редактируются на схеме, а вставка, удаление и раскладка отменяются', { timeout: 50000 }, async t => {
  const browser = await browserType.launch({ ...(executablePath && { executablePath }) });
  t.after(() => browser.close());
  const context = await browser.newContext({ offline: true, acceptDownloads: true, viewport: { width: 1440, height: 900 } });
  const editor = await context.newPage();
  await openPhishing(editor);
  const left = editor.getByRole('button', { name: 'Панель блоков', exact: true });
  const right = editor.getByRole('button', { name: 'Панель свойств', exact: true });
  const region = editor.getByRole('region', { name: 'Схема сценария', exact: true });
  const initialWidth = (await region.boundingBox()).width;
  await left.click();
  await right.click();
  assert.equal(await editor.locator('#block-panel').isVisible(), false);
  assert.equal(await editor.locator('#inspector-panel').isVisible(), false);
  assert.ok((await region.boundingBox()).width > initialWidth + 100);
  await editor.getByRole('button', { name: 'По ширине', exact: true }).click();
  const urgent = editor.locator('.wire-hit[data-node-id="urgency"][data-edge-index="0"]');
  await urgent.waitFor({ state: 'attached' });

  async function clickWire(button = 'left') {
    const point = await urgent.evaluate(path => {
      const matrix = path.getScreenCTM();
      const point = path.getPointAtLength(path.getTotalLength() / 2).matrixTransform(matrix);
      return { x: point.x, y: point.y };
    });
    await editor.mouse.click(point.x, point.y, { button });
  }

  await clickWire();
  await editor.locator('.current-edge').getByLabel('Подпись на схеме').waitFor();
  assert.equal(await right.getAttribute('aria-expanded'), 'true');
  assert.equal(await editor.locator('.current-edge').getByLabel('Подпись на схеме').inputValue(), 'Срочно');
  const openEdgeMenu = () => urgent.press('Shift+F10');
  await clickWire('right');
  await editor.getByRole('menuitem', { name: 'Показать ветку перехода' }).click();
  assert.equal(await editor.locator('.graph-card[data-node-id="register"]').count(), 0);
  assert.equal(await editor.locator('.graph-card[data-node-id="urgent"]').count(), 1);
  assert.equal(await editor.locator('.wire-hit[data-node-id="urgency"]').count(), 1);
  await editor.getByRole('button', { name: 'Вся схема', exact: true }).click();
  await left.click();
  const search = editor.getByRole('searchbox', { name: 'Поиск по блокам' });
  await search.fill('оригиналы хранилище');
  await editor.locator('.step-list-results button').filter({ hasText: 'Собрать и сопоставить данные' }).click();
  assert.equal(await editor.locator('.graph-card.selected').getAttribute('data-node-id'), 'evidence');
  await search.fill('');

  await openEdgeMenu();
  await editor.getByRole('menuitem', { name: 'Вставить · Действие' }).click();
  assert.equal(await editor.locator('.graph-card').count(), 11);
  assert.match(await urgent.getAttribute('aria-label'), /в «Действие» · Срочно/);
  assert.equal(await editor.locator('.wire-hit').filter({ hasText: /из «Действие» в «Уведомить/ }).count(), 1);
  await region.press('Control+z');
  assert.equal(await editor.locator('.graph-card').count(), 10);
  assert.match(await urgent.getAttribute('aria-label'), /Уведомить.*Срочно/);
  await region.press('Control+Shift+z');
  assert.equal(await editor.locator('.graph-card').count(), 11);

  const inserted = editor.locator('.graph-card').last();
  const before = await inserted.evaluate(card => ({ x: card.offsetLeft, y: card.offsetTop }));
  await editor.getByRole('button', { name: 'Разложить', exact: true }).click();
  assert.notDeepEqual(await inserted.evaluate(card => ({ x: card.offsetLeft, y: card.offsetTop })), before);
  await editor.getByRole('button', { name: 'Отменить', exact: true }).click();
  assert.deepEqual(await inserted.evaluate(card => ({ x: card.offsetLeft, y: card.offsetTop })), before);
  await inserted.press('Shift+F10');
  editor.once('dialog', prompt => prompt.accept());
  await editor.getByRole('menuitem', { name: 'Удалить блок' }).click();
  assert.equal(await editor.locator('.graph-card').count(), 10);
  await editor.getByRole('button', { name: 'Отменить', exact: true }).click();
  assert.equal(await editor.locator('.graph-card').count(), 11);
  assert.match(await urgent.getAttribute('aria-label'), /в «Действие» · Срочно/);

  await inserted.press('Shift+F10');
  await editor.getByRole('menuitem', { name: 'Добавить следующий блок' }).click();
  assert.equal(await editor.locator('.graph-card').count(), 12);
  const extra = await editor.locator('.graph-card').last().getAttribute('data-node-id');
  assert.match(await editor.locator('.wire-hit[data-node-id="' + extra + '"]').getAttribute('aria-label'), /Уведомить/);
});

test('тестовые прохождения, дополнительные роли и поля доходят до автономного HTML', { timeout: 50000 }, async t => {
  const browser = await browserType.launch({ ...(executablePath && { executablePath }) });
  t.after(() => browser.close());
  const context = await browser.newContext({ offline: true, acceptDownloads: true });
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'playnarium-author-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const editor = await context.newPage();
  await openPhishing(editor);
  await editor.getByRole('button', { name: 'Тесты', exact: true }).click();
  const dialog = editor.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Новый тест', exact: true }).click();
  await dialog.getByLabel('Название теста').fill('Легитимная рассылка');
  await dialog.getByLabel('Ожидаемый итог').selectOption({ label: 'Завершить как легитимное событие' });
  await dialog.getByRole('radio', { name: 'Нет подтверждённых срочных признаков' }).check();
  await dialog.getByRole('button', { name: 'Записать ответ' }).click();
  await dialog.getByRole('radio', { name: 'Подтверждено легитимное объяснение' }).check();
  await dialog.getByRole('button', { name: 'Записать ответ' }).click();
  await dialog.getByRole('button', { name: 'Сохранить тест' }).click();
  await dialog.getByRole('button', { name: 'Запустить все тесты' }).click();
  await dialog.getByRole('status').filter({ hasText: 'Пройдено 1 из 1' }).waitFor();
  await dialog.getByRole('button', { name: 'Закрыть', exact: true }).click();

  await editor.getByRole('button', { name: 'Свойства', exact: true }).click();
  await dialog.getByRole('button', { name: 'Добавить роль' }).click();
  await dialog.getByLabel('Название роли').fill('Дежурный команды почты');
  await dialog.getByRole('button', { name: 'Закрыть', exact: true }).click();
  const roles = editor.getByLabel('Исполнитель', { exact: true });
  await roles.locator('option').filter({ hasText: 'Техподдержка L1' }).waitFor({ state: 'attached' });
  await roles.locator('option').filter({ hasText: 'Сетевые инженеры' }).waitFor({ state: 'attached' });
  await roles.selectOption({ label: 'Дежурный команды почты' });
  await editor.getByRole('button', { name: 'Поля', exact: true }).click();
  await editor.getByRole('button', { name: 'Добавить поле' }).click();
  await editor.getByLabel('Название поля').fill('ID доказательства');
  await editor.getByRole('checkbox', { name: 'Обязательное поле' }).check();
  await editor.getByRole('button', { name: 'Добавить поле' }).click();
  await editor.getByLabel('Название поля').last().fill('Источник');
  await editor.getByLabel('Тип поля').last().selectOption({ label: 'Выбор из списка' });
  await editor.getByLabel('Варианты по одному на строку').fill('Почтовый шлюз\nПрокси');
  const html = path.join(dir, 'author.html');
  await downloaded(editor, 'Экспорт HTML', html);
  const source = Export.importProject(await fs.readFile(html, 'utf8'));
  assert.equal(source.tests[0].name, 'Легитимная рассылка');
  assert.deepEqual(source.tests[0].answers.map(answer => answer.selected), [['no'], ['benign']]);
  assert.equal(source.nodes[0].fields.length, 2);

  const run = await context.newPage();
  await run.goto(pathToFileURL(html).href);
  await run.locator('.run-stage-meta').getByText('Дежурный команды почты', { exact: true }).waitFor();
  await run.getByRole('button', { name: 'Продолжить', exact: true }).click();
  await run.getByRole('status').filter({ hasText: 'Заполните поле «ID доказательства»' }).waitFor();
  await run.getByLabel('ID доказательства', { exact: true }).fill('SOC-E001');
  await run.getByLabel('Источник', { exact: true }).selectOption({ label: 'Почтовый шлюз' });
  await run.getByRole('button', { name: 'Продолжить', exact: true }).click();
  await run.getByText('Состояние и отчёт', { exact: true }).click();
  const report = path.join(dir, 'report.json');
  await downloaded(run, 'Отчёт JSON', report);
  const first = JSON.parse(await fs.readFile(report, 'utf8')).steps[0];
  assert.equal(first.role, 'Дежурный команды почты');
  assert.deepEqual(first.fields.map(item => item.value), ['SOC-E001', 'Почтовый шлюз']);
  const state = path.join(dir, 'state.json');
  await downloaded(run, 'Сохранить состояние', state);
  await run.reload();
  await run.getByText('Состояние и отчёт', { exact: true }).click();
  await chooseFile(run, 'Загрузить состояние', state);
  await run.getByRole('heading', { name: 'Есть признаки срочного воздействия?' }).waitFor();
  await run.getByRole('button', { name: 'Назад', exact: true }).click();
  assert.equal(await run.getByLabel('ID доказательства', { exact: true }).inputValue(), 'SOC-E001');

  editor.once('dialog', prompt => prompt.accept());
  await chooseFile(editor, 'Открыть JSON / HTML', html);
  await editor.getByText('Плейбук открыт для редактирования.').waitFor();
  await editor.getByRole('button', { name: 'Тесты', exact: true }).click();
  await dialog.getByRole('button', { name: 'Запустить все тесты' }).click();
  await dialog.getByRole('status').filter({ hasText: 'Пройдено 1 из 1' }).waitFor();
});

test('параллельные переходы разводятся у обоих блоков, а длинные подписи полностью видны и доступны', { timeout: 45000 }, async t => {
  const browser = await browserType.launch({ ...(executablePath && { executablePath }) });
  t.after(() => browser.close());
  const context = await browser.newContext({ offline: true, acceptDownloads: true, viewport: { width: 1560, height: 1000 } });
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'playnarium-parallel-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const names = [
    'Проверить подтверждения первого ответственного и сопоставить их с заявкой',
    'Подтверждение получено от второй команды после дополнительной проверки',
    'Обе команды подтвердили выполнение проверки и передали достаточные сведения'
  ];
  const p = Model.fresh('Параллельные переходы');
  const question = Model.newNode('multiple', 'Выбрать подтверждения', 65, 200);
  const finish = Model.newNode('end', 'Зафиксировать итог', 720, 200);
  question.instructions = 'Укажите, какие подтверждения появились.';
  finish.instructions = 'Закройте проверку.';
  question.items = [{ id: 'one', label: names[0] }, { id: 'two', label: names[1] }];
  question.edges = [['one'], ['two'], ['one', 'two']].map((when, i) => ({ target: finish.id, when, label: i === 2 ? names[i] : '' }));
  p.start = question.id;
  p.nodes = [question, finish];
  const json = path.join(dir, 'parallel.json');
  await fs.writeFile(json, JSON.stringify(p));
  const editor = await context.newPage();
  await editor.goto(editorUrl);
  await chooseFile(editor, 'Открыть JSON / HTML', json);
  await editor.getByRole('heading', { name: p.title, exact: true }).waitFor();
  await editor.getByRole('button', { name: 'По ширине', exact: true }).click();

  async function verifyGeometry(page, direction = 'right') {
    const vertical = direction === 'down' || direction === 'up';
    const axis = vertical ? 'x' : 'y';
    const metrics = await page.locator('.wire-hit').evaluateAll(paths => paths.map(path => {
      const { x: fromX, y: fromY } = path.getPointAtLength(0);
      const { x: toX, y: toY } = path.getPointAtLength(path.getTotalLength());
      return { from: { x: fromX, y: fromY }, to: { x: toX, y: toY }, d: path.getAttribute('d') };
    }));
    assert.equal(metrics.length, 3);
    assert.equal(new Set(metrics.map(path => path.d)).size, 3);
    assert.ok(metrics.every((path, i) => i === 0 || (path.from[axis] - metrics[i - 1].from[axis] >= 10
      && Math.abs(path.to[axis] - metrics[i - 1].to[axis]) >= 10)));
    const captions = await page.locator('.wire-label').evaluateAll(labels => labels.map(label => {
      const rect = label.querySelector('rect').getBBox();
      const rows = [...label.querySelectorAll('tspan')];
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height,
        text: rows.map(row => row.textContent).join(''), lines: rows.length,
        longest: Math.max(...rows.map(row => row.getComputedTextLength())) };
    }));
    assert.deepEqual(captions.map(caption => caption.text), names);
    for (const [i, caption] of captions.entries()) {
      assert.ok(caption.lines > 1);
      assert.ok(caption.longest <= caption.width);
      if (i) assert.ok(captions[i - 1][axis] + captions[i - 1][vertical ? 'width' : 'height'] < caption[axis]);
    }
    const cards = await page.locator('.graph-card').evaluateAll(elements => elements.map(card => ({
      x: card.offsetLeft, y: card.offsetTop, width: card.offsetWidth, height: card.offsetHeight
    })));
    const [from, to] = cards;
    for (const route of metrics) {
      if (direction === 'right') {
        assert.ok(Math.abs(route.from.x - (from.x + from.width)) < 1 && Math.abs(route.to.x - to.x) < 1);
      } else {
        assert.ok(Math.abs(route.from.y - (from.y + (direction === 'down' ? from.height : 0))) < 1
          && Math.abs(route.to.y - (to.y + (direction === 'up' ? to.height : 0))) < 1);
      }
    }
    for (const caption of captions) {
      assert.ok(cards.every(card => caption.x + caption.width <= card.x || card.x + card.width <= caption.x
        || caption.y + caption.height <= card.y || card.y + card.height <= caption.y));
    }
  }

  await verifyGeometry(editor);
  await editor.locator('.wire-label[data-edge-index="2"]').click();
  assert.equal(await editor.locator('.current-edge').getByLabel('Подпись на схеме').inputValue(), names[2]);

  finish.x = 380;
  const closeFile = path.join(dir, 'close.json');
  await fs.writeFile(closeFile, JSON.stringify(p));
  await chooseFile(editor, 'Открыть JSON / HTML', closeFile);
  await editor.waitForFunction(id => document.querySelector('.graph-card[data-node-id="' + id + '"]')?.offsetLeft === 380, finish.id);
  await editor.getByRole('button', { name: 'По ширине', exact: true }).click();
  await verifyGeometry(editor);

  const finishCard = editor.getByRole('button', { name: finish.title + ' · Итог', exact: true });
  const cardBox = await finishCard.boundingBox();
  const scale = cardBox.width / await finishCard.evaluate(card => card.offsetWidth);
  const x = cardBox.x + cardBox.width / 2;
  const y = cardBox.y + 35;
  await editor.mouse.move(x, y);
  await editor.mouse.down();
  await editor.mouse.move(x + (question.x - finish.x) * scale, y + 230 * scale, { steps: 8 });
  await verifyGeometry(editor, 'down');
  await editor.mouse.up();

  const html = path.join(dir, 'parallel.html');
  await downloaded(editor, 'Экспорт HTML', html);
  const run = await context.newPage();
  await run.goto(pathToFileURL(html).href);
  await run.getByRole('checkbox', { name: names[1], exact: true }).check();
  await run.getByRole('tab', { name: 'Схема', exact: true }).click();
  await verifyGeometry(run, 'down');
  assert.equal(await run.locator('.wire-label.next').getAttribute('data-edge-index'), '1');
  await run.locator('.wire-label[data-edge-index="2"]').click();
  await run.locator('.diagram-info').getByRole('heading', { name: names[2], exact: true }).waitFor();

  finish.x = question.x;
  finish.y = 24;
  await fs.writeFile(json, JSON.stringify(p));
  editor.once('dialog', prompt => prompt.accept());
  await chooseFile(editor, 'Открыть JSON / HTML', json);
  await editor.waitForFunction(id => document.querySelector('.graph-card[data-node-id="' + id + '"]')?.offsetTop === 24, finish.id);
  await verifyGeometry(editor, 'up');
});

test('пять отдельных условий с общей целью проходят проверку и экспорт', { timeout: 45000 }, async t => {
  const browser = await browserType.launch({ ...(executablePath && { executablePath }) });
  t.after(() => browser.close());
  const context = await browser.newContext({ offline: true, acceptDownloads: true, viewport: { width: 1560, height: 1000 } });
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'playnarium-common-target-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const p = Model.fresh('Сочетания ответов');
  const question = Model.newNode('multiple', 'Выберите наблюдаемые признаки', 65, 260);
  const finish = Model.newNode('end', 'Подтвердить наблюдение', 720, 260);
  question.instructions = 'Выберите один или несколько признаков.';
  finish.instructions = 'Зафиксируйте результаты проверки.';
  question.items = Array.from({ length: 5 }, (_, i) => ({ id: 'item' + i, label: 'Признак ' + (i + 1) }));
  question.edges = question.items.map(({ id }) => ({ target: finish.id, when: [id] }));
  p.start = question.id;
  p.nodes = [question, finish];

  const source = path.join(dir, 'combined.json');
  await fs.writeFile(source, JSON.stringify(p));
  const editor = await context.newPage();
  await editor.goto(editorUrl);
  await chooseFile(editor, 'Открыть JSON / HTML', source);
  await editor.getByRole('heading', { name: p.title, exact: true }).waitFor();
  await editor.getByRole('button', { name: 'Проверить', exact: true }).click();
  await editor.getByText('Ошибок и предупреждений нет.', { exact: false }).waitFor();

  const html = path.join(dir, 'combined.html');
  await downloaded(editor, 'Экспорт HTML', html);
  const run = await context.newPage();
  await run.goto(pathToFileURL(html).href);
  for (const item of question.items) await run.getByRole('checkbox', { name: item.label, exact: true }).check();
  await run.getByRole('tab', { name: 'Схема', exact: true }).click();
  assert.equal(await run.locator('.wire.next').count(), 5);
  await run.getByRole('tab', { name: 'Прохождение', exact: true }).click();
  await run.getByRole('button', { name: 'Продолжить', exact: true }).click();
  await run.getByRole('heading', { name: finish.title, exact: true }).waitFor();
  await run.getByRole('tab', { name: 'Схема', exact: true }).click();
  assert.equal(await run.locator('.wire.taken').count(), 5);

  question.type = 'single';
  question.edges[4].when = question.edges[0].when;
  await fs.writeFile(source, JSON.stringify(p));
  await chooseFile(editor, 'Открыть JSON / HTML', source);
  await editor.getByRole('button', { name: question.title + ' · Один ответ', exact: true }).waitFor();
  await editor.getByRole('button', { name: 'Проверить', exact: true }).click();
  await editor.getByRole('button', { name: /Нет перехода для отдельных ответов.*Признак 5/ }).click();
  assert.equal(await editor.getByRole('button', { name: 'Переходы', exact: true }).getAttribute('aria-pressed'), 'true');
});

test('внешние задачи подтверждаются в блоке ожидания и восстанавливаются без сети', { timeout: 45000 }, async t => {
  const browser = await browserType.launch({ ...(executablePath && { executablePath }) });
  t.after(() => browser.close());
  const context = await browser.newContext({ offline: true, acceptDownloads: true, viewport: { width: 1520, height: 900 } });
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'playnarium-parallel-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const p = Model.fresh('Параллельная проверка');
  const start = Model.newNode('action', 'Запросить работы', 60, 100);
  const review = Model.newNode('action', 'Продолжить анализ', 380, 100);
  const wait = Model.newNode('wait', 'Проверить задачи', 700, 100);
  const end = Model.newNode('end', 'Закрыть инцидент', 1020, 100);
  const logs = Model.newNode('action', 'Собрать логи', 380, 400);
  const logEnd = Model.newNode('end', 'Логи приложены', 700, 400);
  start.edges = [{ target: review.id }, { target: logs.id, kind: 'parallel' }];
  review.edges = [{ target: wait.id }];
  wait.edges = [{ target: end.id }];
  logs.edges = [{ target: logEnd.id }];
  p.start = start.id;
  p.nodes = [start, review, wait, end, logs, logEnd];
  for (const node of p.nodes) node.instructions = 'Запишите подтверждение для текущего этапа.';
  const source = path.join(dir, 'parallel.json');
  await fs.writeFile(source, JSON.stringify(p));

  const editor = await context.newPage();
  await editor.goto(editorUrl);
  await chooseFile(editor, 'Открыть JSON / HTML', source);
  await editor.getByRole('heading', { name: p.title, exact: true }).waitFor();
  const transitions = editor.getByRole('button', { name: 'Переходы', exact: true });
  await transitions.click();
  await editor.getByRole('button', { name: 'Добавить параллельную задачу', exact: true }).click();
  const networkTask = 'Сетевая мера';
  assert.equal(await editor.getByLabel('Тип блока', { exact: true }).inputValue(), 'task');
  await editor.getByLabel('Название блока').fill(networkTask);
  await editor.getByLabel('Инструкция', { exact: true }).fill('Приложите подтверждение работ.');
  await editor.getByLabel('Исполнитель', { exact: true }).selectOption('network');
  await editor.locator('.step-list button').filter({ hasText: wait.title }).click();
  await transitions.click();
  await editor.getByLabel('Правило ожидания').selectOption('all');
  await editor.getByRole('checkbox', { name: logs.title, exact: true }).check();
  await editor.getByRole('checkbox', { name: networkTask, exact: true }).check();
  assert.equal(await editor.locator('.wire.parallel').count(), 2);
  assert.equal(await editor.locator('.wire.dependency').count(), 2);
  await editor.getByRole('button', { name: 'Проверить', exact: true }).click();
  await editor.getByText('Ошибок и предупреждений нет.', { exact: false }).waitFor();

  const html = path.join(dir, 'parallel.html');
  await downloaded(editor, 'Экспорт HTML', html);
  const run = await context.newPage();
  await run.goto(pathToFileURL(html).href);
  const heading = name => run.getByRole('heading', { name, exact: true }).waitFor();
  const advance = run.getByRole('button', { name: 'Продолжить', exact: true });
  const details = run.getByText('Состояние и отчёт', { exact: true });
  const gate = run.getByRole('group', { name: 'Подтверждение выполнения задач', exact: true });
  const logConfirmation = gate.getByRole('checkbox', { name: logs.title, exact: true });
  const networkConfirmation = gate.getByRole('checkbox', { name: networkTask, exact: true });
  await heading(start.title);
  await advance.click();
  await heading(review.title);
  assert.equal(await run.getByRole('button', { name: logs.title, exact: true }).count(), 0);
  assert.equal(await gate.count(), 0);
  await advance.click();
  await heading(wait.title);
  assert.equal(await advance.isDisabled(), true);
  await run.getByRole('tab', { name: 'Схема' }).click();
  await run.getByRole('button', { name: logs.title + ' · Ожидает подтверждения', exact: true }).waitFor();
  await run.getByRole('tab', { name: 'Прохождение' }).click();
  await logConfirmation.check();
  await run.getByRole('tab', { name: 'Схема' }).click();
  await run.getByRole('button', { name: logs.title + ' · Выполнение подтверждено', exact: true }).waitFor();
  await run.getByRole('tab', { name: 'Прохождение' }).click();
  assert.equal(await advance.isDisabled(), true);
  await details.click();
  const state = path.join(dir, 'state.json');
  await downloaded(run, 'Сохранить состояние', state);
  await run.reload();
  await heading(start.title);
  await details.click();
  await chooseFile(run, 'Загрузить состояние', state);
  await heading(wait.title);
  assert.equal(await logConfirmation.isChecked(), true);
  assert.equal(await networkConfirmation.isChecked(), false);
  assert.equal(await advance.isDisabled(), true);
  await networkConfirmation.check();
  assert.equal(await advance.isEnabled(), true);
  await logConfirmation.uncheck();
  assert.equal(await advance.isDisabled(), true);
  await logConfirmation.check();
  await run.getByLabel('Наблюдения и комментарии').fill('Работы подтверждены в тикете.');
  await advance.click();
  await heading(end.title);
  await run.getByRole('button', { name: 'Зафиксировать итог', exact: true }).click();
  await details.click();
  const report = path.join(dir, 'report.json');
  await downloaded(run, 'Отчёт JSON', report);
  const result = JSON.parse(await fs.readFile(report, 'utf8'));
  assert.equal(result.outcome.recorded, true);
  assert.deepEqual(result.tasks.map(task => [task.title, task.completed]), [
    [logs.title, true], [networkTask, true]
  ]);
  assert.equal(result.tasks[1].role, 'Сетевые инженеры');
  assert.deepEqual(result.steps[2].confirmedTasks.map(task => task.title), [networkTask, logs.title]);
  assert.equal(result.steps[2].note, 'Работы подтверждены в тикете.');
  const txt = path.join(dir, 'report.txt');
  await downloaded(run, 'Отчёт TXT', txt);
  assert.match(await fs.readFile(txt, 'utf8'), /Подтверждено выполнение: Сетевая мера/);

  const reopened = await context.newPage();
  await reopened.goto(editorUrl);
  await chooseFile(reopened, 'Открыть JSON / HTML', html);
  await reopened.getByText('Плейбук открыт для редактирования.').waitFor();
  await reopened.locator('.step-list button').filter({ hasText: wait.title }).click();
  await reopened.getByRole('button', { name: 'Переходы', exact: true }).click();
  assert.equal(await reopened.getByRole('checkbox', { name: networkTask, exact: true }).isChecked(), true);
});

test('привязка к сетке и ручное смещение линии работают при зуме и сохраняются', { timeout: 45000 }, async t => {
  const browser = await browserType.launch({ ...(executablePath && { executablePath }) });
  t.after(() => browser.close());
  const context = await browser.newContext({ offline: true, acceptDownloads: true, viewport: { width: 1560, height: 1000 } });
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'playnarium-grid-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));

  const p = Model.fresh('Сетка и стрелки');
  const first = Model.newNode('action', 'Собрать материалы', 103, 143);
  const last = Model.newNode('end', 'Записать результат', 584, 220);
  first.instructions = 'Сохраните материалы проверки.';
  last.instructions = 'Опишите итог.';
  first.edges = [{ target: last.id, label: 'Готово' }];
  p.start = first.id;
  p.nodes = [first, last];
  const source = path.join(dir, 'grid.json');
  await fs.writeFile(source, JSON.stringify(p));

  const editor = await context.newPage();
  await editor.goto(editorUrl);
  await chooseFile(editor, 'Открыть JSON / HTML', source);
  await editor.getByRole('heading', { name: p.title }).waitFor();
  const snap = editor.getByRole('button', { name: 'Привязка к сетке' });
  const node = editor.getByRole('button', { name: first.title + ' · Действие', exact: true });
  const nodePosition = () => node.evaluate(card => [card.offsetLeft, card.offsetTop]);
  assert.equal(await snap.getAttribute('aria-pressed'), 'false');
  assert.deepEqual(await nodePosition(), [103, 143]);
  await snap.click();
  assert.equal(await snap.getAttribute('aria-pressed'), 'true');
  assert.deepEqual(await nodePosition(), [103, 143]);
  await editor.getByRole('button', { name: 'Увеличить масштаб' }).click();
  const box = await node.boundingBox();
  await editor.mouse.move(box.x + 56, box.y + 33);
  await editor.mouse.down();
  await editor.mouse.move(box.x + 96, box.y + 70, { steps: 5 });
  await editor.mouse.up();
  assert.deepEqual(await nodePosition(), [140, 180]);

  const hit = editor.getByRole('button', { name: /Переход из «Собрать материалы»/ });
  await hit.press('Enter');
  const handle = editor.getByRole('button', { name: 'Переместить линию' });
  const pathData = () => hit.getAttribute('d');
  const original = await pathData();
  const button = await handle.boundingBox();
  const x = button.x + button.width / 2;
  const y = button.y + button.height / 2;
  await editor.mouse.move(x, y);
  await editor.mouse.down();
  await editor.mouse.move(x + 40, y + 73, { steps: 5 });
  await editor.mouse.up();
  const adjusted = await pathData();
  assert.notEqual(adjusted, original);

  await editor.getByRole('button', { name: 'Отменить', exact: true }).click();
  assert.equal(await pathData(), original);
  await editor.getByRole('button', { name: 'Повторить', exact: true }).click();
  assert.equal(await pathData(), adjusted);

  const html = path.join(dir, 'grid.html');
  await downloaded(editor, 'Экспорт HTML', html);
  const saved = Export.importProject(await fs.readFile(html, 'utf8'));
  assert.deepEqual(saved.nodes[0].edges[0].routeOffset, { x: 33, y: 61 });

  const run = await context.newPage();
  await run.goto(pathToFileURL(html).href);
  await run.getByRole('tab', { name: 'Схема', exact: true }).click();
  assert.equal(await run.locator('.wire-hit').getAttribute('d'), adjusted);
  assert.equal(await run.locator('.wire-handle').count(), 0);

  await hit.press('Shift+F10');
  await editor.getByRole('menuitem', { name: 'Сбросить положение стрелки' }).click();
  assert.equal(await pathData(), original);
  await editor.reload();
  assert.equal(await snap.getAttribute('aria-pressed'), 'true');
});

test('при перетаскивании изгиба стрелка переподключается со стороны маркера', { timeout: 45000 }, async t => {
  const browser = await browserType.launch({ ...(executablePath && { executablePath }) });
  t.after(() => browser.close());
  const context = await browser.newContext({ offline: true, acceptDownloads: true, viewport: { width: 1560, height: 1000 } });
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'playnarium-bend-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const p = Model.fresh('Перемещение изгиба');
  const start = Model.newNode('action', 'Первый блок', 85, 85);
  const end = Model.newNode('end', 'Второй блок', 400, 380);
  start.instructions = 'Проверьте заявку.';
  end.instructions = 'Запишите итог.';
  start.edges = [{ target: end.id }];
  p.start = start.id;
  p.nodes = [start, end];
  const source = path.join(dir, 'bend.json');
  await fs.writeFile(source, JSON.stringify(p));

  const editor = await context.newPage();
  await editor.goto(editorUrl);
  await chooseFile(editor, 'Открыть JSON / HTML', source);
  await editor.getByRole('heading', { name: p.title }).waitFor();
  const hit = editor.locator('.wire-hit');
  await hit.press('Enter');
  const handle = editor.getByRole('button', { name: 'Переместить линию' });
  const first = editor.locator('.graph-card[data-node-id="' + start.id + '"]');
  const second = editor.locator('.graph-card[data-node-id="' + end.id + '"]');
  const [leftBox, rightBox, marker] = await Promise.all([first.boundingBox(), second.boundingBox(), handle.boundingBox()]);
  const readEnds = path => path.evaluate(element => {
    const from = element.getPointAtLength(0);
    const to = element.getPointAtLength(element.getTotalLength());
    return [from.x, from.y, to.x, to.y];
  });
  const [width, height] = await first.evaluate(card => [card.offsetWidth, card.offsetHeight]);
  assert.equal((await readEnds(hit))[0], start.x + width);

  const markerX = leftBox.x + leftBox.width / 2;
  const markerY = rightBox.y - 13;
  await editor.mouse.move(marker.x + marker.width / 2, marker.y + marker.height / 2);
  await editor.mouse.down();
  await editor.mouse.move(markerX, markerY, { steps: 8 });
  const endpoints = await readEnds(hit);
  assert.equal(endpoints[1], start.y + height);
  assert.ok(Math.abs(endpoints[2] - end.x) < 1);
  const movedMarker = await handle.boundingBox();
  assert.ok(Math.abs(movedMarker.x + movedMarker.width / 2 - markerX) < 2);
  assert.ok(Math.abs(movedMarker.y + movedMarker.height / 2 - markerY) < 2);
  await editor.mouse.up();
  await editor.getByRole('button', { name: 'Отменить', exact: true }).click();
  assert.equal((await readEnds(hit))[0], start.x + width);
  await editor.getByRole('button', { name: 'Повторить', exact: true }).click();

  const html = path.join(dir, 'bend.html');
  await downloaded(editor, 'Экспорт HTML', html);
  const run = await context.newPage();
  await run.goto(pathToFileURL(html).href);
  await run.getByRole('tab', { name: 'Схема', exact: true }).click();
  assert.deepEqual(await readEnds(run.locator('.wire-hit')), endpoints);
});

test('черновики переживают закрытие вкладки, конфликт правок и перезапуск браузера', { timeout: 45000 }, async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'playnarium-profile-'));
  const launch = () => browserType.launchPersistentContext(dir, { offline: true, ...(executablePath && { executablePath }) });
  let context = await launch();
  t.after(async () => {
    await context.close();
    await fs.rm(dir, { recursive: true, force: true });
  });
  const open = async () => {
    const page = await context.newPage();
    await page.goto(editorUrl);
    await page.locator('.workspace').waitFor();
    return page;
  };
  const saved = page => page.getByText('Сохранено в браузере', { exact: true }).waitFor();
  const title = page => page.getByLabel('Название блока');
  const first = await open();
  await addBlock(first, 'Действие');
  await title(first).fill('Исходный');
  await first.getByLabel('Комментарий редактора').fill('Личная заметка');
  await saved(first);
  // Hold the final write until the tab disappears, even on a fast local disk.
  await first.evaluate(() => { Drafts.write = () => new Promise(() => {}); });
  await first.getByLabel('Увеличить масштаб').click();
  await first.getByLabel('Инструкция', { exact: true }).fill('Последняя правка');
  await first.close();
  const a = await open();
  assert.equal(await a.getByLabel('Инструкция', { exact: true }).inputValue(), 'Последняя правка');
  assert.equal(await a.getByLabel('Комментарий редактора').inputValue(), 'Личная заметка');
  assert.equal(await a.locator('#zoom-level').innerText(), '120%');
  const b = await open();
  await title(a).fill('Вариант А');
  await saved(a);
  await title(b).fill('Вариант Б');
  await saved(b);
  await b.getByText(/Ваши правки сохранены отдельной копией/).waitFor();
  await a.reload();
  assert.equal(await title(a).inputValue(), 'Вариант А');
  await context.close();
  context = await launch();
  const c = await open();
  assert.equal(await title(c).inputValue(), 'Вариант Б');
  await c.getByRole('button', { name: 'Новый', exact: true }).click();
  await saved(c);
  await c.reload();
  await c.getByText('Черновики', { exact: true }).click();
  await c.locator('.draft-list').waitFor();
  assert.equal(await c.locator('.draft-list .toolbar').count(), 3);
  assert.equal(await c.locator('.graph-node').count(), 0);
  await c.locator('.draft-list .toolbar').last().locator('button').first().click();
  assert.equal(await title(c).inputValue(), 'Вариант А');
});

test('старый черновик переносится, аварийная копия восстанавливается после сбоя записи', { timeout: 30000 }, async t => {
  const browser = await browserType.launch({ ...(executablePath && { executablePath }) });
  t.after(() => browser.close());
  const context = await browser.newContext({ offline: true });
  const page = await context.newPage();
  const legacy = Model.fresh('Прежний проект');
  await page.goto(editorUrl);
  await page.locator('.workspace').waitFor();
  await page.evaluate(p => localStorage.setItem('playnarium-editor:draft@1', JSON.stringify(p)), legacy);
  await page.reload();
  await page.getByRole('heading', { name: legacy.title }).waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem('playnarium-editor:draft@1')), null);
  // Recovery must fork if another tab has advanced the same draft.
  const other = await context.newPage();
  await other.goto(editorUrl);
  await addBlock(other, 'Итог');
  await other.getByText('Сохранено в браузере', { exact: true }).waitFor();
  await page.evaluate(() => {
    Drafts.write = async () => { throw new DOMException('Quota', 'QuotaExceededError'); };
  });
  await addBlock(page, 'Действие');
  await page.getByLabel('Название блока').fill('Незавершённая запись');
  await page.getByText('Хранение ограничено · сохраните JSON').waitFor();
  await page.reload();
  assert.equal(await page.getByLabel('Название блока').inputValue(), 'Незавершённая запись');
  assert.equal(await page.evaluate(() => Object.keys(localStorage).some(key => key.startsWith(Drafts.rescue))), false);
  assert.deepEqual(await page.evaluate(async () => {
    const rows = await Drafts.list();
    return Promise.all(rows.map(async row => (await Drafts.read(row.key)).project.nodes[0].type));
  }), ['action', 'end']);
});
