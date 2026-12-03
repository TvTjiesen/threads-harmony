import { common } from '@kit.AbilityKit';
import { preferences } from '@kit.ArkData';
import { LengthMetrics } from '@kit.ArkUI';
import { PublicPost, PublicPostPage, requestThreadsPosts } from '../model/ThreadsReader';
import { OfficialPostPage, OfficialProfilePage, requestOfficialPost, requestOfficialProfile } from '../model/OfficialThreadsReader';
import { OfficialMedia } from './OfficialMedia';
import { AccountFeedPane } from './AccountFeedPane';
import { federatedPostKey, requestDirectThreadsPostsAll } from '../model/ThreadsFederation';
import { AuthorCursor, AuthorPage, decodeFederatedAuthors, MAX_FEDERATED_AUTHORS, mergeFederatedBatch,
  normalizeFederatedAuthor } from '../model/FederatedFeed';

@Component
export struct ThreadsPublicPane {
  onClose: () => void = () => {};
  onOpen: (post: PublicPost, relay: boolean) => void = (_post: PublicPost, _relay: boolean) => {};
  @State private relay: boolean = false;
  @State private official: boolean = false;
  @State private accountFeed: boolean = false;
  @State private officialDetailOpen: boolean = false;
  @State private officialPost: PublicPost = { id: '', username: '', text: '', permalink: '', timestamp: '', mediaType: '' };
  @State private officialReplies: PublicPost[] = [];
  @State private officialBusy: boolean = false;
  @State private officialError: string = '';
  @State private officialPagination: string = 'unverified';
  @State private subscriptions: string[] = [];
  @State private subscriptionBusy: boolean = true;
  @State private subscriptionNotice: string = '';
  @State private combined: boolean = false;
  @State private authorCursors: AuthorCursor[] = [];
  @State private failedAuthors: string[] = [];
  @State private partialAuthors: string[] = [];
  @State private query: string = '';
  @State private posts: PublicPost[] = [];
  @State private cursor: string = '';
  @State private busy: boolean = false;
  @State private hasResult: boolean = false;
  @State private notice: string = '';
  @State private appendNotice: string = '';
  private serial: number = 0;
  private detailSerial: number = 0;
  private readonly searchController: SearchController = new SearchController();

  aboutToAppear(): void { this.loadSubscriptions(); }

  private async subscriptionStore(): Promise<preferences.Preferences> {
    const context = this.getUIContext().getHostContext() as common.UIAbilityContext | undefined;
    if (!context) { throw new Error('No UI context'); }
    return preferences.getPreferences(context, { name: 'federated_reader' });
  }

  private async loadSubscriptions(): Promise<void> {
    try {
      const store = await this.subscriptionStore();
      const value = await store.get('public_authors', '[]');
      if (typeof value !== 'string') { throw new Error('Invalid subscriptions'); }
      this.subscriptions = decodeFederatedAuthors(value);
    } catch (_error) { this.subscriptionNotice = '本机订阅暂时无法读取。'; }
    finally { this.subscriptionBusy = false; }
  }

  private async toggleSubscription(input: string): Promise<void> {
    const author = normalizeFederatedAuthor(input);
    if (!author || this.subscriptionBusy || this.busy) { return; }
    const remove = this.subscriptions.includes(author);
    if (!remove && this.subscriptions.length >= MAX_FEDERATED_AUTHORS) {
      this.subscriptionNotice = '本机最多订阅 6 位公开作者。';
      return;
    }
    this.subscriptionBusy = true;
    this.subscriptionNotice = '';
    const next = remove ? this.subscriptions.filter((item: string) => item !== author) : [...this.subscriptions, author];
    try {
      const store = await this.subscriptionStore();
      await store.put('public_authors', JSON.stringify(next));
      await store.flush();
      this.subscriptions = next;
      if (this.combined && remove) {
        this.posts = this.posts.filter((post: PublicPost) => post.username.toLowerCase() !== author);
        this.authorCursors = this.authorCursors.filter((item: AuthorCursor) => item.author !== author);
        this.failedAuthors = this.failedAuthors.filter((item: string) => item !== author);
        this.partialAuthors = this.partialAuthors.filter((item: string) => item !== author);
      }
      this.subscriptionNotice = remove ? '已从本机订阅移除。' : '已添加到本机订阅。';
    } catch (_error) { this.subscriptionNotice = '未能保存本机订阅，请重试。'; }
    finally { this.subscriptionBusy = false; }
  }

  private async getPage(author: string, cursor: string, relay: boolean): Promise<PublicPostPage> {
    return relay ? requestThreadsPosts(author, cursor) : requestDirectThreadsPostsAll(author, cursor);
  }

  private async getAuthorPage(author: string, cursor: string, relay: boolean): Promise<AuthorPage> {
    try { return { author: author, page: await this.getPage(author, cursor, relay) }; }
    catch (_error) { return { author: author, page: { posts: [], nextCursor: cursor, error: '暂时无法读取。' } }; }
  }

  private async loadCombined(append: boolean): Promise<void> {
    if (this.busy || this.subscriptionBusy || this.subscriptions.length === 0) { return; }
    if (!append) { this.searchController.stopEditing(); }
    const wasCombined = this.combined;
    this.busy = true;
    this.combined = true;
    this.notice = '';
    this.appendNotice = '';
    const relay = this.relay;
    const attempt = ++this.serial;
    const known = append ? this.authorCursors.slice() : [];
    const authors = this.subscriptions.filter((author: string) =>
      known.find((item: AuthorCursor) => item.author === author)?.finished !== true);
    const pages: AuthorPage[] = [];
    try {
      for (let index = 0; index < authors.length; index += 1) {
        const author = authors[index];
        const pending: Promise<AuthorPage>[] = [this.getAuthorPage(author,
          known.find((item: AuthorCursor) => item.author === author)?.cursor ?? '', relay)];
        const batch = await Promise.all(pending);
        if (attempt !== this.serial) { return; }
        pages.push(...batch);
      }
      const allFailed = pages.length > 0 && pages.every((item: AuthorPage) => item.page.error !== '' && item.page.posts.length === 0);
      const next = mergeFederatedBatch(wasCombined ? this.posts : [], wasCombined ? this.authorCursors : [],
        pages, !append);
      this.posts = next.posts;
      this.authorCursors = next.cursors;
      this.failedAuthors = next.failedAuthors;
      this.partialAuthors = next.partialAuthors;
      this.hasResult = true;
      if (allFailed && this.posts.length === 0) { this.notice = pages[0].page.error; }
    } finally { if (attempt === this.serial) { this.busy = false; } }
  }

  private canAppendCombined(): boolean {
    return this.posts.length < 120 && this.authorCursors.some((item: AuthorCursor) => !item.finished);
  }

  private selectSource(relay: boolean): void {
    if (this.relay !== relay) { this.relay = relay; this.clearResults(); }
  }

  private selectOfficial(official: boolean): void {
    if (this.official !== official) { this.official = official; this.officialDetailOpen = false; this.clearResults(); }
  }

  private async openOfficialPost(post: PublicPost): Promise<void> {
    const match = /\/post\/([A-Za-z0-9_-]{1,100})/.exec(post.permalink);
    if (!match || this.officialBusy) { return; }
    this.officialDetailOpen = true;
    this.officialPost = post;
    this.officialReplies = [];
    this.officialError = '';
    this.officialPagination = 'unverified';
    this.officialBusy = true;
    const attempt = ++this.detailSerial;
    try {
      const result: OfficialPostPage = await requestOfficialPost(post.username, match[1]);
      if (attempt !== this.detailSerial) { return; }
      if (result.post) { this.officialPost = result.post; }
      this.officialReplies = result.replies;
      this.officialError = result.error;
      this.officialPagination = result.pagination;
    } catch (_error) {
      if (attempt === this.detailSerial) { this.officialError = '暂时无法读取公开首屏。'; }
    } finally { if (attempt === this.detailSerial) { this.officialBusy = false; } }
  }

  private closeOfficialDetail(): void {
    this.detailSerial += 1;
    this.officialDetailOpen = false;
    this.officialBusy = false;
  }

  aboutToDisappear(): void {
    this.serial += 1;
    this.closeOfficialDetail();
  }

  private clearResults(): void {
    this.serial += 1;
    this.posts = [];
    this.cursor = '';
    this.notice = '';
    this.appendNotice = '';
    this.authorCursors = [];
    this.failedAuthors = [];
    this.partialAuthors = [];
    this.combined = false;
    this.busy = false;
    this.hasResult = false;
    this.closeOfficialDetail();
  }

  private async load(append: boolean): Promise<void> {
    if (this.busy || !this.query.trim() || (append && !this.cursor)) { return; }
    if (!append) { this.searchController.stopEditing(); }
    const attempt = ++this.serial;
    const after = append ? this.cursor : '';
    this.busy = true;
    this.notice = '';
    this.appendNotice = '';
    if (!append) {
      this.posts = [];
      this.cursor = '';
      this.hasResult = false;
      this.combined = false;
    }
    try {
      if (this.official) {
        const page: OfficialProfilePage = await requestOfficialProfile(this.query);
        if (attempt !== this.serial) { return; }
        this.posts = page.posts;
        this.cursor = '';
        this.notice = page.error;
        this.appendNotice = page.pagination === 'unverified' ? '仅公开首屏，分页尚未验证；查看更多回复需要正常登录。' :
          page.pagination === 'login_required' ? '查看更多回复需要正常登录。' : '';
        this.hasResult = true;
        return;
      }
      const page = await this.getPage(this.query, after, this.relay);
      if (attempt !== this.serial) { return; }
      if (page.error && page.posts.length === 0) {
        if (append) { this.appendNotice = page.error; } else { this.notice = page.error; }
        return;
      }
      const combined = this.posts.slice();
      for (const item of page.posts) {
        if (combined.length >= 100) { break; }
        const key = federatedPostKey(item);
        if (!combined.some((existing: PublicPost) => federatedPostKey(existing) === key)) { combined.push(item); }
      }
      this.posts = combined;
      const hasMoreFederatedNodes = page.nextCursor.split('|').some((part: string) => part.length > 0 && !part.endsWith('=-'));
      this.cursor = page.nextCursor && hasMoreFederatedNodes && combined.length < 100 ? page.nextCursor : '';
      if (page.error) { this.appendNotice = '部分联邦节点暂不可用；已显示其它节点的结果，可重试更多。'; }
      this.hasResult = true;
    } catch (_error) {
      if (attempt === this.serial) {
        if (append) { this.appendNotice = '未能读取下一页，已加载的帖子仍在。'; }
        else { this.notice = '请求暂未完成，请重试。'; }
      }
    } finally {
      if (attempt === this.serial) { this.busy = false; }
    }
  }

  private partialSummary(): string {
    const unavailable = this.failedAuthors.map((author: string) => '@' + author);
    const partial = this.partialAuthors.filter((author: string) => !this.failedAuthors.includes(author))
      .map((author: string) => '@' + author + '（部分节点失败）');
    return '暂未完整读取：' + unavailable.concat(partial).join('、');
  }

  @Builder
  ReaderHeader() {
    Column({ space: 10 }) {
      Button(this.officialDetailOpen ? '返回作者页' : '返回').id('threads-public-back').buttonStyle(ButtonStyleMode.TEXTUAL)
        .fontColor($r('app.color.timeline_text_body')).constraintSize({ minHeight: 48 }).onClick(() => {
          if (this.officialDetailOpen) { this.closeOfficialDetail(); } else { this.onClose(); }
        })
      Text('Threads 公开阅读').width('100%').fontSize('28fp').fontWeight(FontWeight.Bold)
        .fontColor($r('app.color.timeline_text_primary'))
      Column({ space: 4 }) {
        Text(this.official ? 'Threads 官方公开网页 · 只读' : '联邦公开内容 · 原生阅读').fontSize('15fp').fontWeight(FontWeight.Medium)
          .width('100%').fontColor($r('app.color.timeline_text_primary'))
        Text(this.official ? '按完整用户名读取公开作者页和帖子首屏；不读取关注首页流。匿名网页可能要求正常登录，分页尚未验证。' :
          '只读三个联邦节点已收到的公开 Threads 帖子合并结果；可能重复或遗漏，非官网全量。本机订阅不是账号关注。')
          .width('100%').fontSize('14fp').fontColor($r('app.color.timeline_text_secondary'))
          .wordBreak(WordBreak.BREAK_WORD)
      }.id('threads-public-source').width('100%').alignItems(HorizontalAlign.Start)
        .padding(12).backgroundColor($r('app.color.timeline_surface_muted')).borderRadius(12)
      Flex({ wrap: FlexWrap.Wrap, alignItems: ItemAlign.Center, space: { main: LengthMetrics.vp(8) } }) {
        Button(this.official ? '官方公开' : '选择官方公开').id('threads-source-official')
          .buttonStyle(this.official ? ButtonStyleMode.EMPHASIZED : ButtonStyleMode.TEXTUAL)
          .constraintSize({ minHeight: 48 }).onClick(() => this.selectOfficial(true))
        Button(!this.official ? '联邦公开' : '选择联邦公开').id('threads-source-federated')
          .buttonStyle(!this.official ? ButtonStyleMode.EMPHASIZED : ButtonStyleMode.TEXTUAL)
          .constraintSize({ minHeight: 48 }).onClick(() => this.selectOfficial(false))
        Button(this.accountFeed ? '账号首页' : '选择账号首页').id('threads-source-account')
          .buttonStyle(this.accountFeed ? ButtonStyleMode.EMPHASIZED : ButtonStyleMode.TEXTUAL)
          .constraintSize({ minHeight: 48 }).onClick(() => { this.accountFeed = true; this.official = true; this.officialDetailOpen = false; this.clearResults(); })
      }.width('100%')
      if (!this.official) {
        Flex({ wrap: FlexWrap.Wrap, alignItems: ItemAlign.Center, space: { main: LengthMetrics.vp(8) } }) {
          Button(this.relay ? '切回设备直连' : '切换开发中转').id('federated-switch-source')
            .buttonStyle(ButtonStyleMode.TEXTUAL).constraintSize({ minHeight: 48 })
            .onClick(() => this.selectSource(!this.relay))
          Text(this.relay ? '开发中转（仅调试）' : '设备直连 3 个公开联邦节点').id('federated-source-mode')
            .fontSize('13fp').fontColor($r('app.color.timeline_text_secondary'))
        }.width('100%')
      }
      Button('试读 @threads').id('threads-public-example').buttonStyle(ButtonStyleMode.TEXTUAL)
        .constraintSize({ minHeight: 48 }).enabled(!this.busy).onClick(() => {
          this.query = 'threads';
          this.clearResults();
          this.load(false);
        })
      Search({ value: this.query, placeholder: '例如 @threads', controller: this.searchController })
        .id('threads-public-query').width('100%').constraintSize({ minHeight: 48 }).maxLength(31)
        .fontColor($r('app.color.timeline_text_body')).backgroundColor($r('app.color.timeline_surface_muted'))
        .accessibilityText('Threads 公开用户名')
        .onChange((value: string) => { if (value !== this.query) { this.query = value; this.clearResults(); } })
        .onSubmit(() => { this.load(false); })
      Button(this.busy ? '读取中…' : '读取公开帖子').id('threads-public-submit')
        .buttonStyle(ButtonStyleMode.EMPHASIZED).constraintSize({ minHeight: 48, maxWidth: '100%' })
        .enabled(!this.busy && this.query.trim().length > 0).onClick(() => { this.load(false); })
      if (this.notice) {
        Text(this.notice).id('threads-public-error').width('100%').fontSize('15fp')
          .fontColor($r('app.color.timeline_text_primary')).accessibilityLevel('yes')
      } else if (this.hasResult && this.posts.length === 0 && !this.busy) {
        Text(this.official ? '该作者当前没有可显示的公开帖子。' :
          this.combined ? '该节点没有可显示的订阅帖子。' : '这个联邦节点没有找到该作者的公开帖子。')
          .fontSize('15fp').fontColor($r('app.color.timeline_text_secondary'))
      }
      if (this.official && this.hasResult && this.appendNotice) {
        Text(this.appendNotice).id('official-profile-limit').width('100%').fontSize('14fp')
          .fontColor($r('app.color.timeline_text_secondary'))
      }
      if (!this.official && normalizeFederatedAuthor(this.query) && !this.combined) {
        Button(this.subscriptions.includes(normalizeFederatedAuthor(this.query)) ? '移除本机订阅' : '添加到本机订阅')
          .id('federated-subscribe').buttonStyle(ButtonStyleMode.TEXTUAL).constraintSize({ minHeight: 48 })
          .enabled(!this.subscriptionBusy && !this.busy).onClick(() => { this.toggleSubscription(this.query); })
      }
      if (!this.official && this.subscriptions.length > 0) {
        Text('本机订阅 · ' + this.subscriptions.length).fontSize('16fp').fontWeight(FontWeight.Medium)
          .fontColor($r('app.color.timeline_text_primary'))
        Flex({ wrap: FlexWrap.Wrap, space: { main: LengthMetrics.vp(8) } }) {
          ForEach(this.subscriptions, (author: string) => {
            Button('@' + author).id('federated-subscribed-' + author).buttonStyle(ButtonStyleMode.TEXTUAL)
              .constraintSize({ minHeight: 48 }).onClick(() => { this.query = author; this.clearResults(); this.load(false); })
          }, (author: string) => author)
        }.width('100%')
        Button(this.combined ? '刷新订阅时间线' : '打开订阅时间线').id('federated-open-feed')
          .buttonStyle(ButtonStyleMode.NORMAL).constraintSize({ minHeight: 48 })
          .enabled(!this.busy && !this.subscriptionBusy).onClick(() => { this.loadCombined(false); })
      }
      if (this.subscriptionNotice) { Text(this.subscriptionNotice).fontColor($r('app.color.timeline_text_secondary')) }
      if (this.combined) {
        Text('本机订阅时间线').id('federated-feed-title').fontSize('21fp').fontWeight(FontWeight.Bold)
          .fontColor($r('app.color.timeline_text_primary'))
        if (this.failedAuthors.length > 0 || this.partialAuthors.length > 0) {
          Text(this.partialSummary())
            .id('federated-partial').fontSize('14fp').fontColor($r('app.color.timeline_text_secondary'))
        }
      }
    }.width('100%').alignItems(HorizontalAlign.Start)
  }

  @Builder
  OfficialDetail() {
    Column() {
      Button('返回作者页').id('official-detail-back').buttonStyle(ButtonStyleMode.TEXTUAL)
        .constraintSize({ minHeight: 48 }).onClick(() => { this.closeOfficialDetail(); })
      List({ space: 12 }) {
        ListItem() {
          Column({ space: 10 }) {
            Text('官方公开帖子 · 原生只读').fontSize('22fp').fontWeight(FontWeight.Bold)
              .fontColor($r('app.color.timeline_text_primary'))
            Text('@' + this.officialPost.username).fontSize('17fp').fontWeight(FontWeight.Bold)
              .fontColor($r('app.color.timeline_text_primary'))
            Text(this.officialPost.text || '此帖没有可显示的正文。').id('official-detail-body')
              .width('100%').fontSize('18fp').wordBreak(WordBreak.BREAK_WORD).fontColor($r('app.color.timeline_text_body'))
            if ((this.officialPost.media?.length ?? 0) > 0) {
              OfficialMedia({ items: this.officialPost.media ?? [] })
            }
            Text((this.officialPost.media?.length ?? 0) > 0
              ? '媒体经开发中转只读加载。仅公开首屏，分页尚未验证。'
              : '仅公开首屏，分页尚未验证。').fontSize('14fp')
              .fontColor($r('app.color.timeline_text_secondary'))
            Text('公开首屏回复').fontSize('20fp').fontWeight(FontWeight.Bold).fontColor($r('app.color.timeline_text_primary'))
            if (this.officialBusy) {
              Text('正在读取公开首屏…').id('official-detail-loading').fontColor($r('app.color.timeline_text_secondary'))
            } else if (this.officialError) {
              Text(this.officialError).id('official-detail-error').fontColor($r('app.color.timeline_text_body'))
              Button('重试公开首屏').constraintSize({ minHeight: 48 }).onClick(() => { this.openOfficialPost(this.officialPost); })
            } else if (this.officialReplies.length === 0) {
              Text('首屏没有可显示的公开回复。').fontColor($r('app.color.timeline_text_secondary'))
            }
            Text(this.officialPagination === 'login_required' ? '查看更多回复需要正常登录。' :
              this.officialPagination === 'end' ? '已显示本次公开页面返回的回复。' : '仅公开首屏，分页尚未验证；查看更多回复可能需要正常登录。')
              .id('official-detail-limit').fontSize('14fp').fontColor($r('app.color.timeline_text_secondary'))
          }.width('100%').alignItems(HorizontalAlign.Start)
        }
        ForEach(this.officialReplies, (reply: PublicPost) => {
          ListItem() {
            Column({ space: 6 }) {
              Text('@' + reply.username).fontSize('16fp').fontWeight(FontWeight.Medium).fontColor($r('app.color.timeline_text_primary'))
              Text(reply.text || '这条回复没有可显示的正文。').id('official-reply-' + reply.id)
                .width('100%').fontSize('16fp').wordBreak(WordBreak.BREAK_WORD).fontColor($r('app.color.timeline_text_body'))
              Divider().color($r('app.color.timeline_border'))
            }.width('100%').alignItems(HorizontalAlign.Start)
          }
        }, (reply: PublicPost) => reply.id)
      }.id('official-detail-list').width('100%').layoutWeight(1).constraintSize({ maxWidth: 680 })
        .padding({ left: 18, right: 18, bottom: 20 }).scrollBar(BarState.Auto)
    }.width('100%').height('100%')
  }

  @Builder
  PostRow(post: PublicPost) {
    Column({ space: 8 }) {
      Text('@' + post.username).id('federated-author-' + (post.source && post.source !== 'mastodon.social' ? post.source + '-' : '') + post.id).fontSize('16fp').fontWeight(FontWeight.Bold).fontColor($r('app.color.timeline_text_primary'))
      if (post.timestamp.length >= 10) {
        Text(post.timestamp.slice(0, 10)).fontSize('12fp').fontColor($r('app.color.timeline_text_secondary'))
      }
      Text(post.text || '此帖没有可显示的正文。').id('federated-body-' + (post.source && post.source !== 'mastodon.social' ? post.source + '-' : '') + post.id).width('100%').wordBreak(WordBreak.BREAK_WORD)
        .fontSize('16fp').fontColor($r('app.color.timeline_text_body'))
      Button(this.official
        ? ((post.media?.length ?? 0) > 0 ? `查看官方公开帖子 · ${post.media!.length} 项媒体` : '查看官方公开帖子')
        : (post.media?.length ?? 0) > 0 ? '详情与媒体' : '查看公开详情')
        .id((this.official ? 'official-open-post-' : 'federated-open-post-') + (post.source && post.source !== 'mastodon.social' ? post.source + '-' : '') + post.id)
        .buttonStyle(ButtonStyleMode.TEXTUAL).constraintSize({ minHeight: 48 })
        .fontColor($r('app.color.timeline_text_primary')).onClick(() => {
          if (this.official) { this.openOfficialPost(post); } else { this.onOpen(post, this.relay); }
        })
      Divider().color($r('app.color.timeline_border'))
    }.width('100%').alignItems(HorizontalAlign.Start).padding({ top: 8, bottom: 8 })
  }

  build() {
    Stack() {
      if (this.accountFeed) {
        AccountFeedPane({
          onClose: () => { this.accountFeed = false; },
          onOpenPost: (post: PublicPost) => { this.official = true; this.openOfficialPost(post); },
          onOpenAuthor: (username: string) => {
            this.accountFeed = false;
            this.official = true;
            this.officialDetailOpen = false;
            this.query = username;
            this.clearResults();
            this.load(false);
          }
        }).visibility(this.officialDetailOpen ? Visibility.None : Visibility.Visible)
      }
      if (this.official && this.officialDetailOpen) {
        this.OfficialDetail()
      }
      if (!this.accountFeed && !(this.official && this.officialDetailOpen)) {
        Column() {
          List({ space: 10 }) {
            ListItem() { this.ReaderHeader() }
            ForEach(this.posts, (post: PublicPost) => {
              ListItem() { this.PostRow(post) }
            }, (post: PublicPost) => (post.source ?? 'mastodon.social') + ':' + post.id)
            if (!this.official && (this.combined ? this.canAppendCombined() : this.cursor.length > 0 || this.appendNotice.length > 0 && this.cursor.indexOf('=') >= 0)) {
              ListItem() {
                Column({ space: 4 }) {
                  if (this.appendNotice) {
                    Text(this.appendNotice).id('threads-public-page-error').width('100%').fontSize('14fp')
                      .fontColor($r('app.color.timeline_text_body')).accessibilityLevel('yes')
                  }
                  Button(this.busy ? '读取中…' : (this.appendNotice ? '重试下一页' : '加载更多'))
                    .id('threads-public-more').buttonStyle(ButtonStyleMode.TEXTUAL)
                    .constraintSize({ minHeight: 48 }).enabled(!this.busy).onClick(() => { if (this.combined) { this.loadCombined(true); } else { this.load(true); } })
                }.width('100%').alignItems(HorizontalAlign.Start)
              }
            }
          }.id('threads-public-list').width('100%').height('100%').constraintSize({ maxWidth: 680 })
            .padding({ left: 18, right: 18, top: 14, bottom: 20 }).scrollBar(BarState.Auto)
        }.width('100%').height('100%').backgroundColor($r('app.color.timeline_surface'))
      }
    }
    .width('100%').height('100%')
  }
}
