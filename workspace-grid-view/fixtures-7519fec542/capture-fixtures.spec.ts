import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import { runProcess } from '@orca/process-host'
import { expect, type Page } from '@stablyai/playwright-test'
import { test as base } from '../../desktop/electron-fixtures/orca-app'
import {
  ensureTerminalVisible, getActiveWorktreeId, getAllWorktreeIds, getStoreState,
  waitForActiveWorktree, waitForSessionReady
} from '../../desktop/renderer-probes/store'
import { execInTerminal, waitForActiveTerminalManager } from '../../terminal/layout/terminal-pane-operations'
import { discoverActivePtyId } from '../../terminal/input/terminal-active-pane'
import { getTerminalContent } from '../../terminal/layout/terminal-pane-identity'
import { dismissSetupScriptPrompts } from '../../workspaces/sidebar/sidebar-setup-prompt'

const OUT = process.env.ORCA_PR_FIXTURE_OUT
if (!OUT) throw new Error('Set ORCA_PR_FIXTURE_OUT to a disposable capture directory')
const fixtures: string[] = []

async function git(cwd: string, args: string[]) {
  const result = await runProcess({ program: 'git', args, cwd, timeoutMs: 30_000 })
  if (result.code !== 0) throw new Error(`Fixture git command failed: ${result.stderr}`)
  return result.stdout.trim()
}

async function createProject(name: string, withWorktree: boolean): Promise<string> {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'orca-publication-fixture-')))
  fixtures.push(root)
  const repo = path.join(root, name)
  mkdirSync(path.join(repo, 'src'), { recursive: true })
  writeFileSync(path.join(repo, 'README.md'), `# ${name}\n\nDisposable Grid View screenshot fixture.\n`)
  writeFileSync(path.join(repo, 'src', 'status.ts'), "export const status = 'fixture'\n")
  await git(repo, ['init', '-q', '--initial-branch=main'])
  await git(repo, ['add', 'README.md', 'src/status.ts'])
  await git(repo, ['-c', 'user.name=Fixture User', '-c', 'user.email=user@example.invalid',
    'commit', '-q', '-m', 'Seed screenshot fixture'])
  if (withWorktree) {
    await git(repo, ['worktree', 'add', '-q', '-b', 'feature/search', path.join(root, 'grid-demo-api-search')])
  }
  return repo
}

const test = base.extend({
  seededRepoPath: async ({ registerPostElectronShutdownCleanup }, use) => {
    const repo = await createProject('grid-demo-api', true)
    registerPostElectronShutdownCleanup(async () => {
      for (const root of fixtures) rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
    })
    await use(repo)
  }
})

test.use({
  orcaAppExtraEnv: {
    USER: 'user', LOGNAME: 'user', HOSTNAME: 'example', SHELL: '/bin/bash',
    PS1: 'user@example $ ', LANG: 'en_US.UTF-8'
  }
})

function cell(page: Page, id: string) {
  return page.locator(`[data-workspace-grid-view-cell="${id}"]`)
}

async function addFromSidebar(page: Page, id: string) {
  await page.locator(`[role="option"][data-worktree-id="${id}"]`).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Add to Grid View', exact: true }).click()
}

function visibleTerminalText(raw: string): string {
  return raw.replace(/\u001b\][^\u0007]*(?:\u0007|\u001b\\)/g, '')
    .replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, '')
}

async function prepareTerminal(page: Page, name: string, branch: string) {
  await ensureTerminalVisible(page)
  await waitForActiveTerminalManager(page, 30_000)
  const pty = await discoverActivePtyId(page)
  await execInTerminal(page, pty,
    `export PS1='user@example $ '; unset PROMPT_COMMAND; printf '\\033[2J\\033[3J\\033[H'; printf 'Fixture project: ${name}\\n'; git status --short --branch`)
  await expect.poll(async () => {
    const text = visibleTerminalText(await getTerminalContent(page, 20_000))
    return text.includes(`Fixture project: ${name}`) && text.includes(`## ${branch}`) &&
      text.includes('user@example $ ') && !text.includes('export PS1=')
  }, { timeout: 20_000 }).toBe(true)
}

test('capture three fixture-only Grid View publication images', async ({ orcaPage, electronApp }) => {
  test.setTimeout(240_000)
  mkdirSync(OUT, { recursive: true })
  const consoleErrors: string[] = []
  orcaPage.on('pageerror', error => consoleErrors.push(String(error)))
  orcaPage.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()) })
  const sourceRevision = await git(process.cwd(), ['rev-parse', 'HEAD'])
  const forbidden = [os.homedir(), os.userInfo().username, os.hostname()]
    .filter(value => value.length > 3 && value !== 'user' && value !== 'example')
  const captures: Record<string, unknown>[] = []

  await electronApp.evaluate(({ BrowserWindow }) => {
    for (const win of BrowserWindow.getAllWindows()) if (!win.isDestroyed()) win.setContentSize(1440, 900)
  })
  await expect.poll(() => orcaPage.evaluate(() => [window.innerWidth, window.innerHeight])).toEqual([1440, 900])
  await waitForSessionReady(orcaPage)
  await orcaPage.evaluate(async () => {
    await window.__store?.getState().updateSettings({ uiLanguage: 'en' })
  })
  await expect.poll(() => orcaPage.evaluate(() => document.documentElement.lang)).toBe('en')
  await expect(orcaPage.getByText('Workspace board moved to the bottom bar', { exact: true }))
    .toBeHidden({ timeout: 20_000 })
  const first = await waitForActiveWorktree(orcaPage)
  const second = (await getAllWorktreeIds(orcaPage)).find(id => id !== first)
  expect(second).toBeTruthy()
  if (!second) throw new Error('The fixture secondary worktree is missing')
  await dismissSetupScriptPrompts(orcaPage)
  await prepareTerminal(orcaPage, 'grid-demo-api', 'main')

  async function capture(filename: string, expectedCells: number) {
    await expect(orcaPage.locator('[data-workspace-grid-view-cell]')).toHaveCount(expectedCells)
    await orcaPage.evaluate(() => document.fonts.ready)
    await orcaPage.mouse.move(1436, 896)
    await expect(orcaPage.getByRole('menu')).toHaveCount(0)
    const hidden = await electronApp.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().every(win => win.isDestroyed() || !win.isVisible()))
    expect(hidden).toBe(true)
    const evidence = await orcaPage.evaluate(() => ({
      width: window.innerWidth, height: window.innerHeight,
      text: document.body.innerText,
      terminals: [...(window.__paneManagers?.values() ?? [])].flatMap(manager =>
        manager.getPanes().map(pane => pane.serializeAddon?.serialize?.() ?? '')),
      headerNames: [...document.querySelectorAll('[data-workspace-grid-view-cell-header]')]
        .map(header => header.textContent),
      docOverflowX: document.documentElement.scrollWidth > window.innerWidth + 1
    }))
    for (const text of [evidence.text, ...evidence.terminals.map(visibleTerminalText)]) {
      for (const value of forbidden) expect(text.includes(value), 'Real host/account text must not reach publication').toBe(false)
    }
    expect(evidence.docOverflowX).toBe(false)
    const screenshotPath = path.join(OUT, filename)
    await orcaPage.screenshot({ path: screenshotPath, scale: 'css', animations: 'disabled', caret: 'hide' })
    captures.push({ filename, sourceRevision, viewport: [evidence.width, evidence.height],
      expectedCells, hiddenRenderer: hidden, privateIdentityTextAbsent: true,
      genericPrompt: 'user@example $ ', headerNames: evidence.headerNames,
      sha256: createHash('sha256').update(readFileSync(screenshotPath)).digest('hex') })
  }

  await capture('before-single-workspace.png', 0)
  await addFromSidebar(orcaPage, second)
  await cell(orcaPage, second).getByRole('button', { name: 'Open Workspace' }).click()
  await expect.poll(() => getActiveWorktreeId(orcaPage)).toBe(second)
  await prepareTerminal(orcaPage, 'grid-demo-api', 'feature/search')
  await cell(orcaPage, first).locator('[data-workspace-grid-view-cell-header]').click()
  await expect.poll(() => getActiveWorktreeId(orcaPage)).toBe(first)
  await capture('after-grid-view.png', 2)

  await cell(orcaPage, second).getByRole('button', { name: /Remove from Grid View/ }).click()
  await expect.poll(() => getStoreState<string[]>(orcaPage, 'workspaceGridViewMemberIds')).toEqual([])
  const webRepo = await createProject('grid-demo-web', false)
  const webRepoId = await orcaPage.evaluate(async repoPath => {
    const result = await window.api.repos.add({ path: repoPath })
    if ('error' in result) throw new Error(result.error)
    return result.repo.id
  }, webRepo)
  let webId = ''
  await expect.poll(async () => {
    webId = (await getAllWorktreeIds(orcaPage)).find(id => id.startsWith(`${webRepoId}::`)) ?? ''
    return webId
  }, { timeout: 30_000 }).not.toBe('')
  await dismissSetupScriptPrompts(orcaPage)
  await addFromSidebar(orcaPage, webId)
  await cell(orcaPage, webId).getByRole('button', { name: 'Open Workspace' }).click()
  await expect.poll(() => getActiveWorktreeId(orcaPage)).toBe(webId)
  await prepareTerminal(orcaPage, 'grid-demo-web', 'main')
  await cell(orcaPage, first).locator('[data-workspace-grid-view-cell-header]').click()
  await expect.poll(() => getActiveWorktreeId(orcaPage)).toBe(first)
  await capture('after-cross-project-grid-view.png', 2)
  expect(captures).toHaveLength(3)
  expect(consoleErrors).toEqual([])
  writeFileSync(path.join(OUT, 'capture-manifest.json'), JSON.stringify({
    sourceRepository: 'https://github.com/jinho-yoo-jack/orca', sourceRevision,
    targetPullRequest: 'https://github.com/stablyai/orca/pull/30345',
    freshIsolatedProfile: true, fixtureProjects: ['grid-demo-api', 'grid-demo-web'],
    imagePostProcessing: 'none', consoleErrors, captures
  }, null, 2))
})
