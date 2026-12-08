"""ADD FRESH and REPLACE take the full member settings: what each dialog starts from and what it sends."""
import asyncio
import os
from pathlib import Path
from urllib.parse import parse_qs, urlparse
from playwright.async_api import async_playwright, expect
from browser_navigation import install_navigation_defaults

install_navigation_defaults()
from fs_url import fs_path
from host_isolation import chrome_executable

PORT = os.environ.get('ARCO_CLIENT_PORT', '5203')
ORIGIN = 'http://127.0.0.1:' + PORT
ROOT = Path(__file__).resolve().parents[2]
HTML = '''<!doctype html><html><head><link rel="stylesheet" href="/src/styles/global.css"><link rel="stylesheet" href="/src/styles/matrix.css"><link rel="stylesheet" href="/src/themes/phosphor/phosphor.css"></head><body><div id="fixture"></div>
<script type="module">import RefreshRuntime from '/@react-refresh';
RefreshRuntime.injectIntoGlobalHook(window); window.$RefreshReg$ = () => {};
window.$RefreshSig$ = () => type => type; window.__vite_plugin_react_preamble_installed__ = true;
window.fixtureReady = true;</script></body></html>'''
DIRECTOR = "Director role. Delegate via peer_send, never Task; don't write code; verify claims; plan = rules + tasks; you land."

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=chrome_executable() or None)
        page = await browser.new_page(viewport={'width': 1500, 'height': 1000}, has_touch=True)
        # Standard layout: the controls are checked, not the layout.
        await page.add_init_script("localStorage.setItem('arco.layoutMode', 'standard')")
        blocked, errors = [], []
        async def isolate(route):
            url = urlparse(route.request.url)
            if url.scheme == 'https' and url.netloc in ('fonts.googleapis.com', 'fonts.gstatic.com'):
                await route.fulfill(status=200, content_type='text/css', body='')
                return
            if url.scheme == 'http' and url.netloc == '127.0.0.1:' + PORT and route.request.method == 'GET':
                if url.path == '/api/workflows/events' and parse_qs(url.query).get('view') == ['worker-chat']:
                    before = int(parse_qs(url.query).get('beforeSeq', ['1'])[0])
                    await route.fulfill(json={'rows': [], 'from': 0, 'before': before, 'turnStarts': []})
                    return
                if url.path == '/api/cluster-snapshots':
                    # MEMBERS resolves saved folders through the server, even for an empty list.
                    assert parse_qs(url.query) == {'cwd': ['/projects/fixture']}, url.query
                    await route.fulfill(json={'snapshots': []})
                    return
                if url.path == '/api/outputs':
                    await route.fulfill(json={'outputs': []})
                    return
                if url.path == '/api/public-project/choice':
                    await route.fulfill(json={'choice': None})
                    return
                if url.path == '/api/public-project/remote':
                    await route.fulfill(json={'state': 'none'})
                    return
                if url.path == '/api/public-project/state':
                    await route.fulfill(json={'isGit': False, 'hasState': False, 'tracked': 0, 'trackedSample': [], 'ignored': True, 'ignoreFile': 'default'})
                    return
                if url.path == '/api/storage/scratch':
                    await route.fulfill(json={'exists': False, 'bytes': 0, 'measuredAt': 0, 'keptItems': 0, 'busy': False})
                    return
                if url.path == '/api/storage/policy':
                    await route.fulfill(json={'scratchWarningGiB': 1})
                    return
                if url.path == '/api/project-trust':
                    await route.fulfill(json={'trusted': False})
                    return
                if url.path == '/fixture':
                    await route.fulfill(status=200, content_type='text/html', body=HTML)
                    return
                is_local_fs = url.path.startswith('/@fs/') and fs_path(url.path).resolve().is_relative_to(ROOT)
                if is_local_fs or url.path.startswith(('/@react-refresh', '/@vite/', '/@id/', '/node_modules/.vite/deps/', '/src/', '/phosphor-demo/', '/themes/victor-mono/')):
                    await route.continue_()
                    return
            blocked.append(url.path)
            await route.abort()
        await page.route('**/*', isolate)
        await page.route_web_socket('**/*', lambda ws: None)
        page.on('pageerror', lambda error: errors.append(str(error)))
        await page.goto(ORIGIN + '/fixture')
        await page.wait_for_function('window.fixtureReady === true', timeout=10000)
        await page.evaluate('''async (director) => {
          const React = (await import('/node_modules/.vite/deps/react.js')).default;
          const {createRoot} = (await import('/node_modules/.vite/deps/react-dom_client.js')).default;
          const {ClusterTab} = await import('/src/components/ClusterTab.tsx');
          const {useAppStore:s} = await import('/src/stores/appStore.ts');
          const {handleServerMessage:receive} = await import('/src/ws/handleServerMessage.ts');
          window.fresh=[]; window.raw=[];
          s.setState({connected:true, authStatus:{claude:{loggedIn:true},codex:{loggedIn:true}}});
          s.getState().setWsSendRaw((m) => { raw.push(m); return true; });
          // The first member is the ADD FRESH template; the second is replaced.
          s.getState().createJob('lead',{name:'Lead',workingDirectory:'/projects/fixture',primaryProvider:'claude',primaryModel:'sonnet',primaryEffort:'low',skipPermissions:false,outputStyle:'lite',efficiencyToolFilter:'conservative'});
          s.getState().createJob('helper',{name:'Helper',workingDirectory:'/projects/fixture',primaryProvider:'claude',primaryModel:'sonnet',primaryEffort:'low',skipPermissions:false,fastMode:true,outputStyle:'terse',autoCompaction:{enabled:true,thresholdPercent:70}});
          const members=[{workflowId:'lead',displayName:'Lead',status:'idle',role:director},{workflowId:'helper',displayName:'Helper',status:'idle',role:'Tester',tier:'light',focus:'browser tests'}];
          receive({type:'cluster_state',clusterId:'c1',state:{clusterId:'c1',cwd:'/projects/fixture',createdAt:'',taskBoardMode:'none',taskBoardAttached:false,mailboxDepth:{},members,autoCompaction:{enabled:false,thresholdPercent:80}}},{wsRef:{current:null},scheduleReconnect:()=>{}});
          createRoot(document.getElementById('fixture')).render(React.createElement('div',{style:{display:'flex',flexDirection:'column',overflow:'hidden',width:'100%',height:'calc(100vh / var(--ui-scale, 1))',minHeight:0}},React.createElement(ClusterTab,{clusterId:'c1',onSendToMember:()=>true,onCancelMember:()=>{},onCancelQueuedForMember:()=>{},onUpload:async()=>null,onAddFreshWorkers:(...args)=>fresh.push(args)})));
        }''', DIRECTOR)
        await page.get_by_role('button', name='MEMBERS', exact=True).first.click()

        # ADD FRESH: tuning starts from the first member, work size, focus and
        # auto-compaction start empty, and the request carries every value.
        await page.locator('[data-help="cluster.add-fresh"]').click()
        settings = page.get_by_test_id('add-fresh-settings')
        await expect(settings).to_be_visible()
        await expect(page.get_by_test_id('add-fresh-compaction')).to_have_value('cluster')
        await expect(page.get_by_test_id('add-fresh-compaction').locator('option[value="cluster"]')).to_have_text('CLUSTER DEFAULT (OFF)')
        await expect(page.get_by_test_id('add-fresh-focus')).to_have_value('')
        await page.get_by_role('button', name='SPAWN', exact=True).click()
        sent = await page.evaluate('fresh.at(-1)[2]')
        # The template tab was saved as 'lite' (before 0.1.5): it reads as PLAIN.
        expected = {'tier': None, 'focus': '', 'outputStyle': 'plain', 'efficiencyToolFilter': 'conservative', 'fastMode': False, 'autoCompaction': None}
        assert {k: sent.get(k, 'missing') for k in expected} == expected, sent
        await page.locator('[data-help="cluster.add-fresh"]').click()
        await page.get_by_test_id('add-fresh-tier-heavy').click()
        await page.get_by_test_id('add-fresh-focus').fill('  database  ')
        await page.get_by_test_id('add-fresh-fast-on').click()
        await page.get_by_test_id('add-fresh-filter-off').click()
        await page.get_by_test_id('add-fresh-style-terse').click()
        await page.get_by_test_id('add-fresh-compaction').select_option('on')
        await page.get_by_role('button', name='SPAWN', exact=True).click()
        sent = await page.evaluate('fresh.at(-1)[2]')
        expected = {'tier': 'heavy', 'focus': 'database', 'outputStyle': 'terse', 'efficiencyToolFilter': 'off', 'fastMode': True, 'autoCompaction': {'enabled': True, 'thresholdPercent': 80}}
        assert {k: sent.get(k, 'missing') for k in expected} == expected, sent
        # Codex hides fast mode and the tool filter and sends them off.
        await page.locator('[data-help="cluster.add-fresh"]').click()
        await page.get_by_test_id('add-fresh-fast-on').click()
        await page.locator('button[data-help="cluster.fresh.provider"]', has_text='CODEX').click()
        await expect(page.get_by_test_id('add-fresh-fast-on')).to_have_count(0)
        await expect(page.get_by_test_id('add-fresh-style-normal')).to_be_visible()
        await page.get_by_role('button', name='SPAWN', exact=True).click()
        sent = await page.evaluate('fresh.at(-1)[2]')
        assert sent['provider'] == 'codex' and sent['fastMode'] is False and sent['efficiencyToolFilter'] == 'off', sent

        # REPLACE: starts from the member it replaces, everything changeable.
        helper_row = page.locator('[data-help="cluster.member-replace"]').nth(1)
        await helper_row.click()
        await expect(page.get_by_test_id('replace-name')).to_have_value('Helper')
        await expect(page.get_by_test_id('replace-focus')).to_have_value('browser tests')
        await expect(page.get_by_test_id('replace-compaction')).to_have_value('on')
        await expect(page.get_by_test_id('replace-role-director')).to_be_disabled()
        confirm = page.locator('[data-help="cluster.replace.confirm"]')
        # Unchanged: the request still carries every value as shown.
        await confirm.click()
        await page.wait_for_function("raw.filter(m=>m.type==='cluster_member_replace').length === 1")
        sent = await page.evaluate('raw.at(-1)')
        assert sent['type'] == 'cluster_member_replace' and sent['workflowId'] == 'helper', sent
        expected = {'role': 'Tester', 'tier': 'light', 'focus': 'browser tests', 'outputStyle': 'terse', 'efficiencyToolFilter': 'off', 'fastMode': True, 'autoCompaction': {'enabled': True, 'thresholdPercent': 70}}
        assert {k: sent.get(k, 'missing') for k in expected} == expected, sent
        assert 'name' not in sent and 'provider' not in sent and 'model' not in sent, sent
        # Changed: new name, a preset role, unset work size, cleared focus, other tuning.
        await helper_row.click()
        await page.get_by_test_id('replace-name').fill('Checker')
        await page.get_by_test_id('replace-role-builder').click()
        await page.get_by_test_id('replace-tier-unset').click()
        await page.get_by_test_id('replace-focus').fill('')
        await page.get_by_test_id('replace-fast-off').click()
        await page.get_by_test_id('replace-filter-aggressive').click()
        await page.get_by_test_id('replace-style-normal').click()
        await page.get_by_test_id('replace-compaction').select_option('cluster')
        await confirm.click()
        await page.wait_for_function("raw.filter(m=>m.type==='cluster_member_replace').length === 2")
        sent = await page.evaluate('raw.at(-1)')
        expected = {'name': 'Checker', 'tier': None, 'focus': '', 'outputStyle': 'normal', 'efficiencyToolFilter': 'aggressive', 'fastMode': False, 'autoCompaction': None}
        assert {k: sent.get(k, 'missing') for k in expected} == expected, sent
        assert sent['role'].startswith('Implementer role'), sent
        # Replacement history shares the server-owned transcript preview.
        # One Narrow touch/keyboard journey checks both reduced modes and the
        # explicit zero-turn case, without adding a layout or theme matrix.
        await page.set_viewport_size({'width': 430, 'height': 700})
        await page.evaluate("""async () => {
          const {setLayoutMode} = await import('/src/layout/layoutRange.ts');
          const {applyUiScale} = await import('/src/themes/bootstrap.ts');
          setLayoutMode('narrow');
          applyUiScale(1.1);
        }""")
        await page.get_by_role('button', name='MORE', exact=True).click()
        if await helper_row.count() == 0:
            await page.get_by_role('button', name='MEMBERS', exact=True).first.click()
        await helper_row.click()
        # The real panel must own a bounded scroll box. Locator.click/tap
        # auto-scrolls, so check the wheel and native keyboard focus before
        # the history controls can hide a clipped confirmation button.
        panel = page.get_by_role('dialog', name='CLUSTER PANEL', exact=True)
        scroller = await confirm.evaluate_handle("""el => {
          for (let p=el.parentElement; p; p=p.parentElement) {
            if (getComputedStyle(p).overflowY === 'auto') return p;
          }
          throw new Error('REPLACE has no scroll container');
        }""")
        scroll_box = await scroller.as_element().bounding_box()
        await page.mouse.move(scroll_box['x'] + scroll_box['width'] / 2, scroll_box['y'] + scroll_box['height'] / 2)
        await page.mouse.wheel(0, 2000)
        await page.wait_for_function('el => el.scrollTop > 0', arg=scroller)
        confirm_box = await confirm.bounding_box()
        panel_box = await panel.bounding_box()
        assert confirm_box['y'] >= panel_box['y'] and confirm_box['y'] + confirm_box['height'] <= panel_box['y'] + panel_box['height'], confirm_box
        await page.get_by_role('button', name='CANCEL', exact=True).evaluate('el => el.focus({preventScroll:true})')
        await scroller.evaluate('el => { el.scrollTop = 0; }')
        await page.keyboard.press('Tab')
        await expect(confirm).to_be_focused()
        confirm_box = await confirm.bounding_box()
        assert 0 <= confirm_box['y'] and confirm_box['y'] + confirm_box['height'] <= 700, confirm_box
        history = page.get_by_role('combobox', name='Replacement history')
        await expect(history).to_have_value('none')
        await history.select_option('recent')
        turns = page.get_by_role('spinbutton', name='Recent history turns')
        await expect(turns).to_have_value('10')
        await expect(confirm).to_be_disabled()
        preview_request = await page.evaluate("raw.findLast(m => m.type === 'transcript_worker_preview')")
        assert preview_request['turns'] == 10 and preview_request['replacement'] == {'clusterId': 'c1', 'mode': 'recent'}, preview_request
        async def preview_response(request, selected, available, fallback=False):
            await page.evaluate("""async ({request,selected,available,fallback}) => {
              const {handleServerMessage:receive} = await import('/src/ws/handleServerMessage.ts');
              receive({type:'transcript_worker_result',requestId:request.requestId,preview:{token:'replacement-preview',seed:selected?'quoted history':'',bytes:selected?12345:0,availableTurns:available,selectedTurns:selected,partialIncluded:false,cutoffSeq:30,historyMode:request.replacement.mode,requestedTurns:request.turns,truncated:selected<available,historyFallback:fallback}},{wsRef:{current:null},scheduleReconnect:()=>{}});
            }""", {'request':request,'selected':selected,'available':available,'fallback':fallback})
        await preview_response(preview_request, 7, 30)
        await expect(page.get_by_text('Only 7 of the requested 10 turns fit within 128 KiB.', exact=False)).to_be_visible()
        await expect(confirm).to_be_enabled()
        await turns.fill('51')
        await expect(confirm).to_be_disabled()
        await expect(page.get_by_text('Choose from 1 to 50 turns.', exact=True)).to_be_visible()
        await turns.fill('10')
        await page.wait_for_function("raw.filter(m=>m.type==='transcript_worker_preview').length === 2")
        preview_request = await page.evaluate("raw.findLast(m => m.type === 'transcript_worker_preview')")
        await preview_response(preview_request, 7, 30)
        await confirm.focus()
        await page.keyboard.press('Enter')
        await page.wait_for_function("raw.filter(m=>m.type==='cluster_member_replace').length === 3")
        sent = await page.evaluate('raw.at(-1)')
        assert sent['historyMode'] == 'recent' and sent['historyTurns'] == 10 and sent['historyToken'] == 'replacement-preview', sent
        await helper_row.click()
        await history.select_option('full')
        await expect(confirm).to_be_disabled()
        preview_request = await page.evaluate("raw.findLast(m => m.type === 'transcript_worker_preview')")
        await preview_response(preview_request, 12, 30, True)
        await expect(page.get_by_text('Only the most recent 12 of 30 turns fit within 512 KiB.', exact=False)).to_be_visible()
        await confirm.tap()
        await page.wait_for_function("raw.filter(m=>m.type==='cluster_member_replace').length === 4")
        sent = await page.evaluate('raw.at(-1)')
        assert sent['historyMode'] == 'full' and sent['historyToken'] == 'replacement-preview', sent
        await helper_row.click()
        await history.select_option('recent')
        preview_request = await page.evaluate("raw.findLast(m => m.type === 'transcript_worker_preview')")
        await preview_response(preview_request, 0, 30)
        await expect(page.get_by_text('No whole recent turn fits the history limit.', exact=False)).to_be_visible()
        await expect(confirm).to_be_enabled()
        await page.get_by_role('button', name='CANCEL', exact=True).click()
        # A custom DIRECTOR role while another member directs keeps REPLACE unavailable.
        await helper_row.click()
        await page.get_by_test_id('replace-role-custom').fill('Director of tests')
        await expect(confirm).to_be_disabled()
        assert not errors, errors
        assert not blocked, blocked
        await browser.close()
        print('PASS: ADD FRESH and REPLACE start from the right member and send every member setting')

asyncio.run(main())
