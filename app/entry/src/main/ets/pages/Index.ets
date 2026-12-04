import { webview } from '@kit.ArkWeb';
import { url } from '@kit.ArkTS';
import { preferences } from '@kit.ArkData';
import { ColorMetrics, LengthMetrics, router } from '@kit.ArkUI';
import { common } from '@kit.AbilityKit';

const HOME_URL: string = 'https://www.threads.com/';
const TOP_LEVEL_HOSTS: string[] = [
  'www.threads.com', 'threads.com', 'www.threads.net', 'threads.net',
  'www.instagram.com', 'instagram.com', 'm.instagram.com',
  'accountscenter.instagram.com', 'accountscenter.facebook.com',
  'www.facebook.com', 'facebook.com', 'm.facebook.com',
  'web.facebook.com', 'mbasic.facebook.com',
  'auth.meta.com', 'accounts.meta.com', 'www.meta.com', 'meta.com'
];
const PREF_NAME: string = 'threads_settings';
const KEY_PROXY: string = 'proxy';
const RESUME_PREF_NAME: string = 'threads_public_resume';
const KEY_RESUME_TARGET: string = 'target';
const LOAD_TIMEOUT_MS: number = 20000;
const MOBILE_BROWSER_UA: string = 'Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Mobile Safari/537.36';

// ArkWeb overrides are shared by all Web components in this app, even across page instances.
class AppProxyState {
  pending: boolean = false;
  active: string = '';
  hasApplied: boolean = false;
  requiresConfirmation: boolean = false;
  onSettled: (() => void) | undefined = undefined;
}
const appProxy = new AppProxyState();

function isAllowedNavigation(target: string): boolean {
  try {
    const parsed = url.URL.parseURL(target);
    return parsed.protocol === 'https:' && parsed.username === '' && parsed.password === '' &&
      (parsed.port === '' || parsed.port === '443') && TOP_LEVEL_HOSTS.includes(parsed.hostname.toLowerCase());
  } catch (_error) {
    return false;
  }
}

// Recovery and explicit resume accept only public routes, without a query or fragment.
function publicThreadsTarget(target: string, includeHome: boolean = true): string {
  if (!isAllowedNavigation(target)) {
    return '';
  }
  try {
    const parsed = url.URL.parseURL(target);
    if (!['www.threads.com', 'threads.com', 'www.threads.net', 'threads.net'].includes(parsed.hostname.toLowerCase())) {
      return '';
    }
    const path = parsed.pathname;
    if ((includeHome && path === '/') || /^\/@[a-z0-9._]+(?:\/post\/[a-z0-9_-]+)?\/?$/i.test(path)) {
      return `https://${parsed.hostname.toLowerCase()}${path}`;
    }
  } catch (_error) {
    return '';
  }
  return '';
}

// Keep the request query for in-memory correlation only; a fragment is not sent in the request.
function mainFrameKey(target: string): string {
  if (!isAllowedNavigation(target)) {
    return '';
  }
  return url.URL.parseURL(target).href.split('#', 1)[0];
}

// ArkWeb ProxyConfig accepts [scheme://]host[:port], not paths or credentials.
function normalizeProxy(raw: string): string {
  const value = raw.trim();
  if (value.length === 0) {
    return '';
  }
  const match: RegExpMatchArray | null = value.match(/^(?:(https?|socks):\/\/)?([a-z0-9.-]+|\[[0-9a-f:]+\])(?::(\d{1,5}))?$/i);
  if (match === null) {
    return '';
  }
  const scheme: string = match[1] === null || match[1] === undefined ? 'http' : match[1].toLowerCase();
  const host: string = match[2];
  const port: string = match[3] === null || match[3] === undefined ? '' : match[3];
  if (port.length > 0) {
    const number: number = Number.parseInt(port, 10);
    if (number <= 0 || number > 65535) {
      return '';
    }
  }
  return port.length > 0 ? `${scheme}://${host}:${port}` : `${scheme}://${host}`;
}

@Entry
@Component
struct Index {
  private controller: webview.WebviewController = new webview.WebviewController();
  private prefs: preferences.Preferences | null = null;
  @State private busy: boolean = true;
  @State private banner: string = '';
  @State private proxyInput: string = '';
  @State private proxyActive: string = '';
  @State private showSettings: boolean = false;
  @State private webReady: boolean = false;
  private loadAttempt: number = 0;
  private blankReplayedAttempt: number = -1;
  private activeMainFrame: string = '';
  private supersededMainFrames: string[] = [];
  private retryTarget: string = HOME_URL;
  private loadWatchdog: number | undefined = undefined;
  @State private browserFallback: boolean = false;
  private startupPaused: boolean = true;
  private initialLoginMode: boolean = false;
  @State private proxyPending: boolean = false;
  @State private externalHomeFailed: boolean = false;
  @State private externalPageFailedUrl: string = '';
  private proxyWaiter: (() => void) | undefined = undefined;
  private resumePrefs: preferences.Preferences | null = null;
  @State private showResume: boolean = false;
  @State private resumeReady: boolean = false;
  @State private resumeTarget: string = '';
  @State private resumeHasValue: boolean = false;
  @State private resumeNotice: string = '';
  @State private sessionDetected: boolean = false;

  private refreshSessionBanner(): void {
    try {
      const origins: string[] = ['https://www.threads.com', 'https://threads.com', 'https://www.threads.net'];
      let hasUid = false;
      let hasSid = false;
      for (const origin of origins) {
        const raw = webview.WebCookieManager.fetchCookieSync(origin);
        if (typeof raw !== 'string' || raw.length === 0) { continue; }
        for (const part of raw.split(';')) {
          const eq = part.indexOf('=');
          if (eq < 0) { continue; }
          const key = part.slice(0, eq).trim().toLowerCase();
          const val = part.slice(eq + 1).trim();
          if (key === 'ds_user_id' && /^[0-9]{1,30}$/.test(val)) { hasUid = true; }
          if (key === 'sessionid' && val.length >= 8) { hasSid = true; }
        }
      }
      const nextDetected = hasUid && hasSid;
      if (nextDetected && !this.sessionDetected) {
        try { webview.WebCookieManager.saveCookieAsync(); } catch (_saveErr) {}
      }
      this.sessionDetected = nextDetected;
    } catch (_error) {
      this.sessionDetected = false;
    }
  }

  private showPublicResume(): void {
    this.resumeNotice = '';
    if (!this.resumeReady) {
      try {
        const prefs = preferences.getPreferencesSync(getContext(this) as Context, { name: RESUME_PREF_NAME });
        const stored = prefs.getSync(KEY_RESUME_TARGET, '');
        const target = typeof stored === 'string' ? publicThreadsTarget(stored, false) : '';
        this.resumeTarget = stored === target ? target : '';
        this.resumeHasValue = stored !== '';
        this.resumePrefs = prefs;
        this.resumeReady = true;
      } catch (_error) {
        this.resumeNotice = '无法读取续读地址。请关闭面板后重试。';
      }
    }
    if (this.resumeHasValue && this.resumeTarget.length === 0) {
      this.resumeNotice = '已存地址无效，不能打开。可忘记或保存新的地址。';
    }
    this.showResume = true;
  }

  private writePublicResume(prefs: preferences.Preferences, target: string): void {
    if (target.length > 0) {
      prefs.putSync(KEY_RESUME_TARGET, target);
    } else {
      prefs.deleteSync(KEY_RESUME_TARGET);
    }
  }

  private commitPublicResume(target: string): boolean {
    const prefs = this.resumePrefs;
    if (prefs === null) {
      return false;
    }
    try {
      this.writePublicResume(prefs, target);
      prefs.flushSync();
    } catch (_error) {
      // A failed flush must not leave a new address in the shared Preferences cache.
      try {
        this.writePublicResume(prefs, this.resumeTarget);
      } catch (_restoreError) {
        // Still report the original write failure.
      }
      return false;
    }
    this.resumeTarget = target;
    this.resumeHasValue = target.length > 0;
    return true;
  }

  private canSavePublicResume(): boolean {
    return this.resumeReady && this.canNavigate() && !this.busy && !this.browserFallback;
  }

  private savePublicResume(): void {
    if (!this.canSavePublicResume()) {
      return;
    }
    let target: string;
    try {
      target = publicThreadsTarget(this.controller.getUrl(), false);
    } catch (_error) {
      this.resumeNotice = '无法获取当前网页地址，请稍后重试。';
      return;
    }
    if (target.length === 0) {
      this.resumeNotice = '只能保存当前的 Threads 公开作者页或帖子页。';
      return;
    }
    this.resumeNotice = this.commitPublicResume(target) ? '已保存当前网页地址。' : '未能保存续读地址，请重试。';
  }

  private openPublicResume(): void {
    if (!this.resumeReady) {
      return;
    }
    if (!this.canNavigate() || this.busy) {
      this.resumeNotice = '网页尚未就绪。请等当前请求结束，再试一次。';
      return;
    }
    const target = publicThreadsTarget(this.resumeTarget, false);
    if (target.length === 0 || target !== this.resumeTarget) {
      return;
    }
    this.showResume = false;
    this.navigatePublicTarget(target);
  }

  private forgetPublicResume(): void {
    if (this.resumeHasValue) {
      this.resumeNotice = this.commitPublicResume('') ? '已忘记续读地址。' : '未能忘记续读地址，请重试。';
    }
  }

  private initializeNetwork(): void {
    if (appProxy.pending) {
      this.proxyPending = true;
      this.failLoading('上一项代理操作仍在等待系统。可返回或用系统浏览器对照。');
      this.proxyWaiter = () => {
        this.proxyWaiter = undefined;
        this.proxyPending = false;
        if (this.webReady) {
          this.initializeNetwork();
        }
      };
      appProxy.onSettled = this.proxyWaiter;
      return;
    }
    this.proxyActive = appProxy.active;
    this.proxyInput = appProxy.active;
    let saved: preferences.ValueType = '';
    try {
      const context = getContext(this) as Context;
      this.prefs = preferences.getPreferencesSync(context, { name: PREF_NAME });
      saved = this.prefs.getSync(KEY_PROXY, '');
    } catch (_error) {
      this.busy = false;
      this.banner = '读取网络设置失败。请在 ⚙ 中重新选择代理或关闭代理。';
      return;
    }
    if (appProxy.requiresConfirmation) {
      this.failLoading('系统已返回代理状态。请在 ⚙ 中确认使用该代理或关闭代理。');
      return;
    }
    if (appProxy.hasApplied || saved === '') {
      this.startupPaused = false;
      this.loadInitialTarget();
      return;
    }
    const rule: string = typeof saved === 'string' ? normalizeProxy(saved) : '';
    if (rule.length === 0) {
      const removed = this.persistProxy('');
      this.busy = false;
      this.banner = removed
        ? '已移除无效代理设置。请在 ⚙ 中重新选择网络。'
        : '无效代理设置未能移除。请在 ⚙ 中重新选择网络。';
      return;
    }
    this.proxyInput = rule;
    this.changeProxy(rule, true);
  }

  private persistProxy(rule: string): boolean {
    const prefs = this.prefs;
    if (prefs === null) {
      return false;
    }
    try {
      if (rule.length > 0) {
        prefs.putSync(KEY_PROXY, rule);
      } else {
        prefs.deleteSync(KEY_PROXY);
      }
      prefs.flushSync();
      return true;
    } catch (_error) {
      return false;
    }
  }

  private canNavigate(): boolean {
    return this.webReady && !this.startupPaused && !this.proxyPending && !appProxy.pending;
  }

  private finishLoading(): void {
    this.loadAttempt++;
    this.activeMainFrame = '';
    if (this.loadWatchdog !== undefined) {
      clearTimeout(this.loadWatchdog);
      this.loadWatchdog = undefined;
    }
    this.busy = false;
  }

  private stopLoading(): void {
    this.finishLoading();
    if (this.webReady) {
      try {
        this.controller.stop();
      } catch (_error) {
        // An inactive Web instance must not prevent proxy configuration.
      }
    }
  }

  private changeProxy(target: string, fromSaved: boolean): void {
    if (!this.webReady || this.proxyPending || appProxy.pending) {
      return;
    }
    if (target === appProxy.active) {
      appProxy.requiresConfirmation = false;
      appProxy.hasApplied = true;
      this.startupPaused = false;
      this.proxyInput = target;
      const saved = this.persistProxy(target);
      if (fromSaved) {
        this.loadInitialTarget();
      } else {
        this.loadHome();
      }
      if (!saved) {
        this.banner = '本次网络设置已就绪，但未能保存。';
      }
      return;
    }

    appProxy.pending = true;
    this.proxyPending = true;
    this.stopLoading();
    this.browserFallback = false;
    this.banner = target.length > 0 ? '正在应用代理…' : '正在关闭代理…';
    let timedOut: boolean = false;
    let settled: boolean = false;
    let removedSavedRule: boolean = false;
    const watchdog: number = setTimeout(() => {
      if (settled) {
        return;
      }
      timedOut = true;
      // A timeout does not cancel ArkWeb's request. Keep navigation and the next operation blocked.
      if (fromSaved) {
        removedSavedRule = this.persistProxy('');
      }
      if (this.webReady) {
        this.failLoading('代理操作等待系统回调超时。可用系统浏览器对照，或结束应用进程后重开。' +
          (fromSaved && !removedSavedRule ? ' 未能清除旧设置。' : ''));
      }
    }, LOAD_TIMEOUT_MS);

    const finish = (success: boolean): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(watchdog);
      appProxy.pending = false;
      const waiter = appProxy.onSettled;
      appProxy.onSettled = undefined;
      if (this.webReady) { this.proxyPending = false; }
      try {
        if (!success) {
          if (fromSaved) {
            removedSavedRule = this.persistProxy('');
          }
          if (this.webReady) {
            if (fromSaved) {
              this.proxyInput = '';
              this.startupPaused = true;
            }
            let message = target.length > 0 ? '应用代理失败。' : '关闭代理失败，仍保留上次确认的设置。';
            if (fromSaved) {
              message += removedSavedRule ? ' 已清除旧设置，请在 ⚙ 中重新选择网络。'
                : ' 未能清除旧设置，请在 ⚙ 中重新选择网络。';
            }
            this.failLoading(message);
          }
          return;
        }

        appProxy.active = target;
        appProxy.hasApplied = true;
        appProxy.requiresConfirmation = fromSaved && timedOut;
        if (this.webReady) {
          this.proxyActive = target;
          this.proxyInput = target;
        }
        if (fromSaved && timedOut) {
          // Keep the confirmation gate across page reentry as well.
          if (this.webReady) {
            this.failLoading('系统已返回代理状态。请在 ⚙ 中确认使用该代理或关闭代理。' +
              (!removedSavedRule ? ' 旧设置未能清除。' : ''));
          }
          return;
        }
        const saved = this.persistProxy(target);
        if (this.webReady) {
          this.startupPaused = false;
          if (fromSaved) {
            this.loadInitialTarget();
          } else {
            this.loadHome();
          }
          if (!saved) {
            this.banner = '本次网络设置已生效，但未能保存。';
          }
        }
      } finally {
        if (waiter !== undefined) { waiter(); }
      }
    };

    try {
      if (target.length > 0) {
        const config = new webview.ProxyConfig();
        config.insertProxyRule(target);
        webview.ProxyController.applyProxyOverride(config, () => finish(true));
      } else {
        webview.ProxyController.removeProxyOverride(() => finish(true));
      }
    } catch (_error) {
      finish(false);
    }
  }

  private saveProxy(): void {
    if (!this.webReady || this.proxyPending) {
      return;
    }
    const rule = normalizeProxy(this.proxyInput);
    if (rule.length === 0) {
      this.banner = '代理地址格式不对，应为 主机名或 IP:端口。';
      return;
    }
    this.changeProxy(rule, false);
  }

  private clearProxy(): void {
    this.changeProxy('', false);
  }

  private clearWebSessionData(): void {
    try { webview.WebCookieManager.clearAllCookiesSync(); } catch (_e) {}
    try { this.controller.removeCache(true); } catch (_e) {}
    this.sessionDetected = false;
    this.banner = '已清理网页缓存与 Cookie，可重新登录。';
  }

  private beginLoading(key: string): void {
    const previousKey = this.activeMainFrame;
    this.finishLoading();
    if (!Array.isArray(this.supersededMainFrames)) {
      this.supersededMainFrames = [];
    }
    if (previousKey && previousKey !== key) {
      if (this.supersededMainFrames.length >= 16) {
        this.supersededMainFrames = [];
      }
      if (!this.supersededMainFrames.includes(previousKey)) {
        this.supersededMainFrames.push(previousKey);
      }
    }
    this.supersededMainFrames = this.supersededMainFrames.filter((item: string) => item !== key);
    this.activeMainFrame = key;
    const attempt = this.loadAttempt;
    this.busy = true;
    this.banner = '';
    this.browserFallback = false;
    this.externalHomeFailed = false;
    this.externalPageFailedUrl = '';
    this.loadWatchdog = setTimeout(() => {
      if (this.loadAttempt === attempt && this.busy && this.canNavigate()) {
        this.failLoading('Threads 网页加载超时。可重试，或用系统浏览器对照。', this.retryTarget);
        this.stopLoading();
      }
    }, LOAD_TIMEOUT_MS);
  }

  private failLoading(message: string, target: string = HOME_URL): void {
    this.finishLoading();
    this.retryTarget = publicThreadsTarget(target) || HOME_URL;
    this.banner = message;
    this.browserFallback = true;
  }

  private resolveInitialLoginMode(): boolean {
    try {
      if (typeof AppStorage !== 'undefined') {
        const mode = AppStorage.get<string>('threadsWebEntryMode');
        AppStorage.setOrCreate('threadsWebEntryMode', '');
        if (mode === 'login') {
          return true;
        }
      }
    } catch (_error) {}
    try {
      const params = this.getUIContext().getRouter().getParams() as Record<string, Object> | undefined;
      if (params !== undefined && params !== null && params['mode'] === 'login') {
        return true;
      }
    } catch (_error) {}
    try {
      const params = router.getParams() as Record<string, Object> | undefined;
      if (params !== undefined && params !== null && params['mode'] === 'login') {
        return true;
      }
    } catch (_error) {}
    return false;
  }

  aboutToAppear(): void {
    this.initialLoginMode = this.resolveInitialLoginMode();
  }

  private loadInitialTarget(): void {
    if (!this.canNavigate()) {
      return;
    }
    const wantsLogin = this.initialLoginMode || this.resolveInitialLoginMode();
    this.initialLoginMode = false;
    if (wantsLogin) {
      const loginUrl = `${HOME_URL}login`;
      this.retryTarget = HOME_URL;
      this.beginLoading(loginUrl);
      try {
        this.controller.loadUrl(loginUrl);
      } catch (_error) {
        this.failLoading('应用内网页尚未就绪，可重试或用系统浏览器打开。', HOME_URL);
      }
      return;
    }
    this.loadHome();
  }

  private loadHome(): void {
    this.navigatePublicTarget(HOME_URL);
  }

  private navigatePublicTarget(target: string): void {
    if (!this.canNavigate()) {
      return;
    }
    const safeTarget = publicThreadsTarget(target);
    this.retryTarget = safeTarget.length > 0 ? safeTarget : HOME_URL;
    this.beginLoading(this.retryTarget);
    try {
      this.controller.loadUrl(this.retryTarget);
    } catch (_error) {
      this.failLoading('应用内网页尚未就绪，可重试或用系统浏览器打开。', this.retryTarget);
    }
  }

  private retry(): void {
    if (!this.busy) {
      this.navigatePublicTarget(this.retryTarget);
    }
  }

  private refreshPage(): void {
    if (!this.canNavigate() || this.busy) {
      return;
    }
    if (this.browserFallback) {
      this.retry();
      return;
    }
    try {
      const current = this.controller.getUrl();
      if (current === '' || current === 'about:blank') {
        this.loadHome();
        return;
      }
      const safeTarget = publicThreadsTarget(current);
      if (safeTarget.length === 0) {
        this.banner = '此页面不会由应用重载。可使用网页自身的操作，或返回后重新打开 Threads。';
        return;
      }
      if (current !== safeTarget) {
        this.navigatePublicTarget(safeTarget);
        return;
      }
      this.retryTarget = safeTarget;
      this.beginLoading(safeTarget);
      this.controller.refresh();
    } catch (_error) {
      this.failLoading('无法刷新当前网页。可重试，或用系统浏览器对照。', this.activeMainFrame);
    }
  }

  private handlePageBegin(target: string): void {
    if (!this.canNavigate() || this.browserFallback || !isAllowedNavigation(target)) {
      return;
    }
    const key = mainFrameKey(target);
    if (this.activeMainFrame && key !== this.activeMainFrame) {
      if (Array.isArray(this.supersededMainFrames) && this.supersededMainFrames.includes(key)) {
        return;
      }
      if (this.busy) {
        this.activeMainFrame = key;
      } else {
        return;
      }
    }
    this.retryTarget = publicThreadsTarget(target) || HOME_URL;
    if (!this.busy) {
      this.beginLoading(key);
    }
  }

  private isActiveMainFrame(target: string): boolean {
    return this.canNavigate() && this.busy && this.activeMainFrame !== '' &&
      mainFrameKey(target) === this.activeMainFrame;
  }

  aboutToDisappear(): void {
    this.webReady = false;
    if (this.proxyWaiter !== undefined && appProxy.onSettled === this.proxyWaiter) {
      appProxy.onSettled = undefined;
    }
    this.proxyWaiter = undefined;
    this.finishLoading();
  }

  private async openExternalHome(): Promise<void> {
    this.externalHomeFailed = false;
    this.externalHomeFailed = !(await this.launchExternal(HOME_URL));
  }

  private async openExternalPage(): Promise<void> {
    if (!this.browserFallback) {
      return;
    }
    const target = publicThreadsTarget(this.retryTarget) || HOME_URL;
    const attempt = this.loadAttempt;
    this.externalPageFailedUrl = '';
    if (!(await this.launchExternal(target)) && this.browserFallback && this.loadAttempt === attempt) {
      this.externalPageFailedUrl = target;
    }
  }

  private async launchExternal(target: string): Promise<boolean> {
    try {
      const context = this.getUIContext().getHostContext() as common.UIAbilityContext | undefined;
      if (!context) {
        return false;
      }
      await context.openLink(target, { appLinkingOnly: false });
      return true;
    } catch (_error) {
      return false;
    }
  }

  private goBack(): boolean {
    if (this.canNavigate()) {
      try {
        if (this.controller.accessBackward()) {
          this.controller.backward();
          return true;
        }
      } catch (_error) {
        // The web controller may have detached; the app can still go back.
      }
    }
    if (Number(router.getLength()) > 1) {
      router.back();
      return true;
    }
    return false;
  }

  onBackPress(): boolean {
    if (this.showResume) {
      this.showResume = false;
      return true;
    }
    if (this.showSettings) {
      this.showSettings = false;
      return true;
    }
    return this.goBack();
  }

  @Builder
  WebAction(icon: Resource, label: string, controlId: string, action: () => void) {
    Button({ type: ButtonType.Circle, stateEffect: true }) {
      SymbolGlyph(icon).fontSize('21vp').fontColor([$r('app.color.timeline_text_primary')])
        .accessibilityLevel('no')
    }
    .id(controlId).width(48).height(48).padding(0).buttonStyle(ButtonStyleMode.TEXTUAL)
    .backgroundColor($r('app.color.timeline_toolbar_button'))
    .focusable(true).focusBox({ margin: LengthMetrics.vp(-2),
      strokeColor: ColorMetrics.resourceColor($r('app.color.timeline_text_primary')), strokeWidth: LengthMetrics.vp(2) })
    .accessibilityGroup(true).accessibilityText(label).onClick(action)
  }

  @Builder
  WebToolbar() {
    Column() {
      Row({ space: 4 }) {
        this.WebAction($r('sys.symbol.chevron_left'), '返回上一页', 'web-back', () => { this.goBack(); })
        Text('Threads').fontSize('20fp').fontWeight(FontWeight.Medium).maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis }).layoutWeight(1)
          .fontColor($r('app.color.timeline_text_primary')).margin({ left: 4, right: 4 })
        if (Number(router.getLength()) > 1) {
          this.WebAction($r('sys.symbol.house'), '返回本地首页', 'web-local-home', () => { router.back(); })
        }
        this.WebAction($r('sys.symbol.bookmark'), '网页续读', 'web-resume', () => { this.showPublicResume(); })
        this.WebAction($r('sys.symbol.gearshape'), '网络设置', 'web-settings', () => { this.showSettings = true; })
        this.WebAction($r('sys.symbol.arrow_clockwise'), '刷新当前网页', 'web-reload', () => { this.refreshPage(); })
      }
      .id('web-toolbar').width('100%').constraintSize({ maxWidth: 960 })
      .padding({ left: 8, right: 8, top: 6, bottom: 6 })
      if (this.sessionDetected && Number(router.getLength()) > 1) {
        Row({ space: 10 }) {
          Text('已检测到 Threads 账号登录').layoutWeight(1).fontSize('14fp').fontWeight(FontWeight.Medium)
            .fontColor($r('app.color.timeline_text_primary'))
          Button('返回原生体验').id('web-login-done').buttonStyle(ButtonStyleMode.TEXTUAL)
            .constraintSize({ minHeight: 44 }).padding({ left: 14, right: 14 })
            .backgroundColor($r('app.color.timeline_action')).fontColor($r('app.color.timeline_on_action'))
            .onClick(() => { router.back(); })
        }.width('100%').constraintSize({ maxWidth: 960 }).padding({ left: 14, right: 14, top: 8, bottom: 8 })
          .backgroundColor($r('app.color.timeline_surface_muted'))
      }
    }.width('100%')
    .bindSheet($$this.showResume, this.PublicResumePanel(), {
      height: SheetSize.LARGE,
      showClose: false,
      dragBar: true,
      backgroundColor: $r('app.color.timeline_surface')
    })
  }

  @Builder
  ResumeAction(label: string, controlId: string, enabled: boolean, primary: boolean, action: () => void) {
    Button({ type: ButtonType.Normal, stateEffect: true }) {
      Text(label).width('100%').fontSize('16fp').textAlign(TextAlign.Center).wordBreak(WordBreak.BREAK_WORD)
        .fontColor(primary ? $r('app.color.timeline_on_action') : $r('app.color.timeline_text_primary'))
        .accessibilityLevel('no')
    }
    .id(controlId).width('100%').constraintSize({ minHeight: 48 }).borderRadius(12)
    .padding({ top: 10, bottom: 10, left: 12, right: 12 })
    .backgroundColor(primary ? $r('app.color.timeline_action') : $r('app.color.timeline_toolbar_button'))
    .focusable(true).focusBox({ margin: LengthMetrics.vp(-2),
      strokeColor: ColorMetrics.resourceColor($r('app.color.timeline_text_primary')), strokeWidth: LengthMetrics.vp(2) })
    .accessibilityGroup(true).accessibilityText(label).enabled(enabled).onClick(action)
  }

  @Builder
  PublicResumePanel() {
    Scroll() {
      Column({ space: 12 }) {
        Text('网页续读').fontSize('22fp').fontWeight(FontWeight.Medium)
          .fontColor($r('app.color.timeline_text_primary'))
        Text('不记录浏览历史。手动保存的公开作者页或帖子页地址仅留在本机，新地址会替换旧地址。')
          .fontSize('14fp').fontColor($r('app.color.timeline_text_secondary'))
        this.ResumeAction('保存当前公开页', 'web-resume-save', this.canSavePublicResume(), false,
          () => { this.savePublicResume(); })
        if (this.resumeNotice.length > 0) {
          Text(this.resumeNotice).id('web-resume-notice').width('100%').fontSize('14fp').padding(12).borderRadius(12)
            .fontColor($r('app.color.timeline_text_body')).backgroundColor($r('app.color.timeline_surface_muted'))
        }
        Divider().color($r('app.color.timeline_border')).accessibilityLevel('no')
        if (this.resumeTarget.length > 0) {
          Text('已保存的地址').fontSize('16fp').fontWeight(FontWeight.Medium)
            .fontColor($r('app.color.timeline_text_primary'))
          Text(this.resumeTarget).id('web-resume-target').width('100%').fontSize('14fp')
            .fontColor($r('app.color.timeline_text_body')).wordBreak(WordBreak.BREAK_WORD)
          this.ResumeAction('打开已存网页', 'web-resume-open', true, true,
            () => { this.openPublicResume(); })
        } else if (this.resumeReady && !this.resumeHasValue) {
          Text('暂无续读地址').fontSize('14fp').fontColor($r('app.color.timeline_text_secondary'))
        }
        if (this.resumeHasValue) {
          this.ResumeAction('忘记续读地址', 'web-resume-forget', true, false, () => { this.forgetPublicResume(); })
        }
        this.ResumeAction('关闭续读面板', 'web-resume-close', true, false, () => { this.showResume = false; })
      }.width('100%').constraintSize({ maxWidth: 600 }).alignItems(HorizontalAlign.Start)
        .padding({ left: 20, right: 20, top: 12, bottom: 20 })
    }.id('web-resume-panel').width('100%').align(Alignment.Top).scrollBar(BarState.Auto)
  }

  @Builder
  SettingsPanel() {
    Scroll() {
      Column({ space: 12 }) {
        Column({ space: 6 }) {
          Text('网络设置').fontSize('22fp').fontWeight(FontWeight.Medium)
            .fontColor($r('app.color.timeline_text_primary'))
          Text('代理仅作用于应用内网页。可填写已有代理的主机和端口，不含账号或密码。')
            .fontSize('14fp').fontColor($r('app.color.timeline_text_secondary'))
        }.width('100%').alignItems(HorizontalAlign.Start).accessibilityGroup(true)
        Text('代理地址').fontSize('14fp').fontWeight(FontWeight.Medium)
          .fontColor($r('app.color.timeline_text_primary')).accessibilityLevel('no')
        TextInput({ text: this.proxyInput, placeholder: '主机:端口' })
          .id('web-proxy-input').width('100%').constraintSize({ minHeight: 48 })
          .fontColor($r('app.color.timeline_text_primary')).placeholderColor($r('app.color.timeline_text_secondary'))
          .backgroundColor($r('app.color.timeline_surface_muted'))
          .focusBox({ margin: LengthMetrics.vp(-2),
            strokeColor: ColorMetrics.resourceColor($r('app.color.timeline_text_primary')), strokeWidth: LengthMetrics.vp(2) })
          .accessibilityText('代理地址').accessibilityDescription('输入主机名或 IP 地址和端口，不含账号或密码')
          .onChange((value: string) => { this.proxyInput = value; })
        if (this.proxyPending) {
          Text('正在等待系统应用网络设置').fontSize('14fp').fontColor($r('app.color.timeline_text_secondary'))
        } else if (this.proxyActive.length > 0) {
          Text('应用内代理已启用').fontSize('14fp').fontColor($r('app.color.timeline_text_secondary'))
        }
        Flex({ wrap: FlexWrap.Wrap, space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(8) } }) {
          Button('保存并应用').id('web-proxy-save').constraintSize({ minHeight: 48, maxWidth: '100%' })
            .fontSize('15fp').fontColor($r('app.color.timeline_on_action')).backgroundColor($r('app.color.timeline_action'))
            .focusable(true).focusBox({ margin: LengthMetrics.vp(2),
              strokeColor: ColorMetrics.resourceColor($r('app.color.timeline_text_primary')), strokeWidth: LengthMetrics.vp(2) })
            .accessibilityText('保存并应用代理').enabled(this.webReady && !this.proxyPending)
            .onClick(() => { this.saveProxy(); })
          Button('关闭代理').id('web-proxy-clear').constraintSize({ minHeight: 48, maxWidth: '100%' })
            .fontSize('15fp').fontColor($r('app.color.timeline_text_primary'))
            .backgroundColor($r('app.color.timeline_toolbar_button'))
            .focusable(true).focusBox({ margin: LengthMetrics.vp(-2),
              strokeColor: ColorMetrics.resourceColor($r('app.color.timeline_text_primary')), strokeWidth: LengthMetrics.vp(2) })
            .enabled(this.webReady && !this.proxyPending).onClick(() => { this.clearProxy(); })
        }.width('100%')
        Divider().color($r('app.color.timeline_border')).accessibilityLevel('no')
        Button('清理网页缓存与 Cookie').id('web-clear-session')
          .constraintSize({ minHeight: 48, maxWidth: '100%' }).buttonStyle(ButtonStyleMode.TEXTUAL)
          .fontSize('15fp').fontColor($r('app.color.timeline_text_primary'))
          .focusable(true).focusBox({ margin: LengthMetrics.vp(-2),
            strokeColor: ColorMetrics.resourceColor($r('app.color.timeline_text_primary')), strokeWidth: LengthMetrics.vp(2) })
          .onClick(() => { this.clearWebSessionData(); })
        Button('通过系统打开 Threads 网页').id('web-settings-browser')
          .constraintSize({ minHeight: 48, maxWidth: '100%' }).buttonStyle(ButtonStyleMode.TEXTUAL)
          .fontSize('15fp').labelStyle({ maxLines: 2 }).fontColor($r('app.color.timeline_text_primary'))
          .focusable(true).focusBox({ margin: LengthMetrics.vp(-2),
            strokeColor: ColorMetrics.resourceColor($r('app.color.timeline_text_primary')), strokeWidth: LengthMetrics.vp(2) })
          .onClick(() => { this.openExternalHome(); })
        Button('完成').id('web-settings-done').constraintSize({ minHeight: 48, maxWidth: '100%' })
          .buttonStyle(ButtonStyleMode.TEXTUAL).fontSize('15fp').fontColor($r('app.color.timeline_text_primary'))
          .focusable(true).focusBox({ margin: LengthMetrics.vp(-2),
            strokeColor: ColorMetrics.resourceColor($r('app.color.timeline_text_primary')), strokeWidth: LengthMetrics.vp(2) })
          .accessibilityDescription('关闭网络设置').onClick(() => { this.showSettings = false; })
        if (this.banner.length > 0) {
          Text(this.banner).id('web-settings-notice').fontSize('14fp').width('100%').padding(12).borderRadius(12)
            .fontColor($r('app.color.timeline_text_body')).backgroundColor($r('app.color.timeline_surface_muted'))
        }
        if (this.externalHomeFailed) {
          Text(`系统未能打开链接。请在浏览器中手动访问 ${HOME_URL}`).fontSize('14fp')
            .fontColor($r('app.color.timeline_text_body')).wordBreak(WordBreak.BREAK_WORD)
        }
      }.width('100%').constraintSize({ maxWidth: 600 }).alignItems(HorizontalAlign.Start)
        .padding({ left: 20, right: 20, top: 12, bottom: 20 })
    }.width('100%').align(Alignment.Top).scrollBar(BarState.Auto)
  }

  @Builder
  WebNotice() {
    Scroll() {
      Column({ space: 4 }) {
        Text(this.browserFallback ? '网页暂不可用' : '网页提示').fontSize(16).fontWeight(FontWeight.Medium)
          .fontColor($r('app.color.timeline_text_primary'))
        Text(this.banner).fontSize(14).fontColor($r('app.color.timeline_text_body')).width('100%')
        Flex({ wrap: FlexWrap.Wrap }) {
          if (this.browserFallback) {
            if (this.canNavigate()) {
              Button('重试网页').id('web-failure-retry').constraintSize({ minHeight: 48, maxWidth: '100%' })
                .buttonStyle(ButtonStyleMode.TEXTUAL).onClick(() => { this.retry(); })
            }
            Button('用系统浏览器打开').id('web-failure-browser').constraintSize({ minHeight: 48, maxWidth: '100%' })
              .buttonStyle(ButtonStyleMode.TEXTUAL).onClick(() => { this.openExternalPage(); })
          } else if (this.canNavigate()) {
            Button('关闭').id('web-notice-dismiss').constraintSize({ minHeight: 48 })
              .buttonStyle(ButtonStyleMode.TEXTUAL).onClick(() => { this.banner = ''; })
          }
        }.width('100%')
        if (this.externalPageFailedUrl.length > 0) {
          Text(`系统未能打开链接。请在浏览器中手动访问 ${this.externalPageFailedUrl}`).fontSize(14)
            .fontColor($r('app.color.timeline_text_body')).wordBreak(WordBreak.BREAK_WORD)
        }
      }.width('100%').alignItems(HorizontalAlign.Start)
        .padding({ left: 16, right: 16, top: 10, bottom: 4 })
    }.id('web-notice').width('100%').constraintSize({ maxHeight: '38%' })
      .backgroundColor($r('app.color.timeline_surface_muted'))
  }

  build() {
    Column() {
      this.WebToolbar()
      Divider().color($r('app.color.timeline_border'))
      if (this.busy) {
        LoadingProgress().width(20).height(20).margin(4).accessibilityText('加载中')
      }
      if (this.banner.length > 0 && !this.showSettings) {
        this.WebNotice()
      }

      Web({ src: 'about:blank', controller: this.controller })
        .width('100%').layoutWeight(1)
        .javaScriptAccess(true).domStorageAccess(true).databaseAccess(true).fileAccess(false)
        .mixedMode(MixedMode.None).multiWindowAccess(true)
        .onControllerAttached(() => {
          if (!this.webReady) {
            this.webReady = true;
            try {
              webview.WebCookieManager.putAcceptCookieEnabled(true);
              webview.WebCookieManager.putAcceptThirdPartyCookieEnabled(true);
            } catch (_cookieError) {}
            try { this.controller.setCustomUserAgent(MOBILE_BROWSER_UA); } catch (_uaErr) {}
            this.initializeNetwork();
          }
        })
        .onWindowNew((event) => {
          event.handler.setWebController(null);
          const target = event.targetUrl;
          if (!target || target === 'about:blank' || !this.canNavigate()) {
            return;
          }
          const key = mainFrameKey(target);
          if (key === '') {
            if (!this.browserFallback) {
              this.failLoading('已拦截站外跳转。可重新加载 Threads，或在系统浏览器打开官网。');
            }
            return;
          }
          this.retryTarget = publicThreadsTarget(target) || HOME_URL;
          this.beginLoading(key);
          try {
            this.controller.loadUrl(target);
          } catch (_error) {
            this.failLoading('应用内网页尚未就绪，可重试或用系统浏览器打开。', this.retryTarget);
          }
        })
        .onLoadIntercept((event) => {
          if (!event || !event.data.isMainFrame()) {
            return false;
          }
          const target = event.data.getRequestUrl();
          if (target === 'about:blank') {
            return false;
          }
          if (!this.canNavigate()) {
            return true;
          }
          const key = mainFrameKey(target);
          if (key === '') {
            if (!this.browserFallback) {
              this.failLoading('已拦截站外跳转。可重新加载 Threads，或在系统浏览器打开官网。');
            }
            return true;
          }
          if (key !== this.activeMainFrame) {
            this.retryTarget = publicThreadsTarget(target) || HOME_URL;
            this.beginLoading(key);
          }
          return false;
        })
        .onPageBegin((event) => {
          this.handlePageBegin(event.url);
        })
        .onPageEnd((event) => {
          if (event.url === 'about:blank') {
            if (this.canNavigate() && this.busy && this.activeMainFrame !== '' &&
              this.blankReplayedAttempt !== this.loadAttempt) {
              this.blankReplayedAttempt = this.loadAttempt;
              try {
                this.controller.loadUrl(this.activeMainFrame);
              } catch (_error) {
                this.failLoading('应用内网页尚未就绪，可重试或用系统浏览器打开。', this.retryTarget);
              }
            }
            return;
          }
          const key = mainFrameKey(event.url);
          const superseded = Array.isArray(this.supersededMainFrames) && this.supersededMainFrames.includes(key);
          if (this.isActiveMainFrame(event.url) ||
            (this.canNavigate() && this.busy && key !== '' && !superseded)) {
            this.finishLoading();
          }
          this.refreshSessionBanner();
        })
        .onProgressChange((event) => {
          if (event && event.newProgress >= 100) {
            this.refreshSessionBanner();
            if (this.canNavigate() && this.busy) { try { const cur = this.controller.getUrl(); const curKey = mainFrameKey(cur); if (curKey !== '' && !(Array.isArray(this.supersededMainFrames) && this.supersededMainFrames.includes(curKey))) { this.finishLoading(); } } catch (_progressErr) {} }
          }
        })
        .onRefreshAccessedHistory(() => {
          this.refreshSessionBanner();
        })
        .onErrorReceive((event) => {
          if (event.request.isMainFrame()) {
            const errorCode = event.error && typeof event.error.getErrorCode === 'function' ? event.error.getErrorCode() : 0;
            if (errorCode === -3) { return; }
            const target = event.request.getRequestUrl();
            if (this.isActiveMainFrame(target)) {
              this.failLoading(this.proxyActive.length > 0
                ? 'Threads 网页加载失败。可检查应用内代理，或用系统浏览器对照。'
                : 'Threads 网页加载失败。可重试，或用系统浏览器对照。', target);
            }
          }
        })
        .onHttpErrorReceive((event) => {
          if (event.request.isMainFrame()) {
            const target = event.request.getRequestUrl();
            if (this.isActiveMainFrame(target)) {
              this.failLoading(`网页响应异常（HTTP ${event.response.getResponseCode()}）。`, target);
            }
          }
        })
        .onPermissionRequest((event) => { event.request.deny(); })
        .onSslErrorEventReceive((event) => {
          event.handler.handleCancel();
          if (this.canNavigate() && !this.browserFallback) {
            // This callback identifies neither the URL nor whether it is a main-frame error.
            this.banner = '无法验证网页的安全连接。已取消相关请求，不会忽略证书错误。';
          }
        })
    }
    .width('100%').height('100%').backgroundColor($r('app.color.timeline_surface'))
    .bindSheet($$this.showSettings, this.SettingsPanel(), {
      height: SheetSize.LARGE,
      showClose: false,
      dragBar: true,
      backgroundColor: $r('app.color.timeline_surface')
    })
  }
}
