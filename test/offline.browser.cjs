'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { chromium, firefox } = require('playwright-core');
const Export = require('../src/export.js');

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
  const context = await browser.newContext({ offline: true, acceptDownloads: true, viewport: { width: 1520, height: 900 } });
  const network = [];
  context.on('request', request => { if (/^https?:/.test(request.url())) network.push(request.url()); });
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'playnarium-test-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(editorUrl);
  await page.getByRole('heading', { name: 'Новый плейбук', exact: true }).waitFor();
  assert.equal(await page.locator('.graph-node').count(), 0);
  await page.getByRole('button', { name: 'Шаблоны', exact: true }).click();
  assert.equal(await page.locator('.template-card').count(), 15);
  await page.locator('.topbar').getByRole('button', { name: 'ATT&CK', exact: true }).click();
  await page.getByRole('searchbox', { name: 'Поиск по ATT&CK' }).fill('T1059.001');
  await page.locator('.catalog-row summary').filter({ hasText: 'PowerShell' }).waitFor();
  await page.getByRole('button', { name: 'Редактор', exact: true }).click();
  await page.getByRole('button', { name: 'Новый', exact: true }).click();
  await page.getByRole('heading', { name: 'Новый плейбук', exact: true }).waitFor();
  await addBlock(page, 'Действие');
  await page.getByLabel('Название блока').fill('Первичный триаж');
  await page.getByLabel('Инструкция', { exact: true }).fill('Проверка источников для <алерт>');
  await page.getByRole('button', { name: 'Свойства', exact: true }).click();
  await page.getByLabel('Название', { exact: true }).fill('Офлайн-триаж');
  await page.getByRole('button', { name: 'Закрыть', exact: true }).click();
  await addBlock(page, 'Итог');
  await page.getByLabel('Название блока').fill('Зафиксировать результат');
  await page.getByLabel('Инструкция', { exact: true }).fill('Передать отчёт');
  await page.locator('.step-list button').filter({ hasText: 'Первичный триаж' }).click();
  await page.getByRole('button', { name: 'Переходы', exact: true }).click();
  await page.getByRole('button', { name: 'Добавить переход', exact: true }).click();
  await page.getByLabel('Цель перехода').selectOption({ label: 'Зафиксировать результат' });
  await page.getByRole('button', { name: 'Проверить', exact: true }).click();
  await page.getByText('Ошибок и предупреждений нет.', { exact: false }).waitFor();
  await page.getByRole('button', { name: 'Предпросмотр', exact: true }).click();
  const preview = page.frameLocator('iframe');
  await preview.getByRole('heading', { name: 'Офлайн-триаж' }).waitFor();
  await preview.getByRole('tab', { name: 'Схема', exact: true }).click();
  await preview.getByRole('button', { name: 'Первичный триаж · Текущий этап' }).waitFor();
  assert.equal(await preview.locator('.diagram-wires .wire').count(), 1);
  await page.getByRole('button', { name: 'Закрыть', exact: true }).click();
  const html = path.join(dir, 'triage.html');
  const exportFile = await downloaded(page, 'Экспорт HTML', html);
  assert.equal(exportFile.suggestedFilename(), 'Офлайн-триаж.html');
  const original = Export.importProject(await fs.readFile(html, 'utf8'));
  assert.equal(original.title, 'Офлайн-триаж');
  const source = path.join(dir, 'source.json');
  await downloaded(page, 'Сохранить JSON', source);
  assert.deepEqual(JSON.parse(await fs.readFile(source, 'utf8')), original);

  const run = await context.newPage();
  run.on('pageerror', error => errors.push(error.message));
  await run.goto(pathToFileURL(html).href);
  assert.equal(await run.evaluate(() => document.contentType), 'text/html');
  await run.getByRole('heading', { name: 'Первичный триаж' }).waitFor();
  await run.getByLabel('Инцидент / тикет').fill('SOC-01');
  await run.getByLabel('Критичность по оценке аналитика').selectOption('high');
  await run.getByLabel('Наблюдения и комментарии').fill('Проверено. <img src="https://example.org/observe">');
  await run.getByRole('button', { name: 'Продолжить', exact: true }).click();
  await run.getByRole('heading', { name: 'Зафиксировать результат', exact: true }).waitFor();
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
  await editor.waitForFunction(() => {
    const draft = JSON.parse(localStorage.getItem('playnarium-editor:draft@1'));
    return Boolean(draft?.nodes[0]?.edges[0]?.target);
  });

  await editor.reload();
  assert.equal(await nodes.count(), 0);
  await editor.getByRole('button', { name: 'Восстановить черновик' }).click();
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
