import { ColorMetrics, LengthMetrics, SegmentButtonV2Items, TabSegmentButtonV2 } from '@kit.ArkUI';
import { KeyCode } from '@kit.InputKit';
import { accentColorResource, onAccentColorResource, ThemeAccent } from '../model/AppearanceConfig';
import { PublicPost } from '../model/ThreadsReader';
import { SESSION_LOGGED_IN_KEY } from '../model/ThreadsSessionManager';
import { fetchNativeRecommendedUsers, fetchNativeSearchResults, NativeRecommendedUser,
  NativeSearchPage } from '../model/ThreadsNativeClient';

const OFFICIAL_DISCOVERY_HANDLES: string[] = ['threads', 'mosseri', 'zuck'];

export interface DiscoveryAuthor {
  id: string;
  name: string;
  handle: string;
  avatarColor: string;
  followed: boolean;
  postCount: number;
}

@Builder
function EmptyDiscoveryStatus() {}

@Component
export struct DiscoveryPane {
  @Prop query: string = '';
  @Prop mode: number = 0;
  @Prop authors: DiscoveryAuthor[] = [];
  @Prop topics: string[] = [];
  @Prop hasPosts: boolean = false;
  @Prop themeAccent: ThemeAccent = 'ink';
  @BuilderParam posts: () => void;
  @BuilderParam status: () => void = EmptyDiscoveryStatus;
  onQuery: (value: string) => void = (_value: string): void => {};
  onMode: (value: number) => void = (_value: number): void => {};
  onAuthor: (id: string) => void = (_id: string): void => {};
  onTopic: (topic: string) => void = (_topic: string): void => {};
  onPublicThreads: () => void = () => {};
  onOpenOfficialAuthor: (username: string) => void = (_username: string): void => {};
  onOpenOfficialPost: (post: PublicPost) => void = (): void => {};
  @StorageProp('timelineFontScale') private fontScale: number = 1;
  @StorageProp(SESSION_LOGGED_IN_KEY) @Watch('sessionChanged') private sessionLoggedIn: boolean = false;
  @State private recommendedUsers: NativeRecommendedUser[] = [];
  @State private recommendedLoading: boolean = false;
  @State private recommendedNotice: string = '';
  @State private liveSearchQuery: string = '';
  @State private liveSearchLoading: boolean = false;
  @State private liveSearchPage: NativeSearchPage = { posts: [], users: [], error: '', loginRequired: false };

  private readonly segments: SegmentButtonV2Items = new SegmentButtonV2Items([{ text: '帖子' }, { text: '作者' }]);
  private readonly searchController: SearchController = new SearchController();
  private readonly resultScroller: Scroller = new Scroller();
  private recommendedRequestVersion: number = 0;
  private liveSearchRequestVersion: number = 0;
  private mounted: boolean = false;

  aboutToAppear(): void {
    this.mounted = true;
    this.sessionChanged();
  }

  aboutToDisappear(): void {
    this.mounted = false;
    this.recommendedRequestVersion += 1;
    this.liveSearchRequestVersion += 1;
  }

  private sessionChanged(): void {
    if (!this.mounted) { return; }
    this.recommendedRequestVersion += 1;
    this.liveSearchRequestVersion += 1;
    this.recommendedUsers = [];
    this.recommendedLoading = false;
    this.recommendedNotice = '';
    this.liveSearchQuery = '';
    this.liveSearchLoading = false;
    this.liveSearchPage = { posts: [], users: [], error: '', loginRequired: false };
    if (this.sessionLoggedIn) { this.loadRecommendedCreators(); }
  }

  private async loadRecommendedCreators(): Promise<void> {
    if (!this.mounted || !this.sessionLoggedIn || this.recommendedLoading) { return; }
    const current: number = ++this.recommendedRequestVersion;
    this.recommendedLoading = true;
    this.recommendedNotice = '';
    try {
      const users: NativeRecommendedUser[] = await fetchNativeRecommendedUsers();
      if (!this.mounted || current !== this.recommendedRequestVersion || !this.sessionLoggedIn) { return; }
      this.recommendedUsers = users;
      if (users.length === 0) { this.recommendedNotice = '暂未获取到推荐创作者，请稍后再试。'; }
    } catch (_error) {
      if (this.mounted && current === this.recommendedRequestVersion && this.sessionLoggedIn) {
        this.recommendedNotice = '推荐创作者暂不可用，请稍后重试。';
      }
    } finally {
      if (this.mounted && current === this.recommendedRequestVersion) { this.recommendedLoading = false; }
    }
  }

  private async loadLiveSearch(query: string): Promise<void> {
    const cleanQuery: string = query.trim().slice(0, 120);
    if (!this.mounted || cleanQuery.length === 0) { return; }
    const current: number = ++this.liveSearchRequestVersion;
    this.liveSearchQuery = cleanQuery;
    this.liveSearchLoading = true;
    this.liveSearchPage = { posts: [], users: [], error: '', loginRequired: false };
    try {
      const page: NativeSearchPage = await fetchNativeSearchResults(cleanQuery);
      if (!this.mounted || current !== this.liveSearchRequestVersion) { return; }
      this.liveSearchPage = page;
    } catch (_error) {
      if (this.mounted && current === this.liveSearchRequestVersion) {
        this.liveSearchPage = { posts: [], users: [], error: 'Threads 实时搜索暂不可用，请稍后重试。',
          loginRequired: false };
      }
    } finally {
      if (this.mounted && current === this.liveSearchRequestVersion) { this.liveSearchLoading = false; }
    }
  }

  private hasQuery(): boolean {
    return this.query.trim().length > 0;
  }

  private hasResults(): boolean {
    return this.mode === 1 ? this.authors.length > 0 : this.hasPosts;
  }

  private emptyQueryText(): string {
    return `没有「${this.query.trim()}」的结果。`;
  }

  private changeQuery(value: string): void {
    if (this.query !== value) {
      this.onQuery(value);
      this.resultScroller.scrollToIndex(0, false, ScrollAlign.START);
    }
  }

  private submitQuery(value: string): void {
    this.searchController.stopEditing();
    this.changeQuery(value.trim());
    this.resultScroller.scrollToIndex(0, false, ScrollAlign.START);
  }

  private selectMode(value: number): void {
    if (this.mode !== value) {
      this.searchController.stopEditing();
      this.onMode(value);
      this.resultScroller.scrollToIndex(0, false, ScrollAlign.START);
    }
  }

  private selectTopic(topic: string): void {
    this.focusSearch();
    this.searchController.stopEditing();
    this.onTopic(topic);
    this.resultScroller.scrollToIndex(0, false, ScrollAlign.START);
  }

  private focusSearch(): void {
    try {
      this.getUIContext().getFocusController().requestFocus('discovery-search');
    } catch (_error) {
      // The search tab may no longer be visible.
    }
  }

  private clearQuery(keepEditing: boolean): void {
    this.focusSearch();
    if (!keepEditing) { this.searchController.stopEditing(); }
    this.changeQuery('');
  }

  @Builder
  SearchField() {
    Search({ value: this.query, placeholder: this.mode === 1 ? '搜索作者' : '搜索帖子',
      controller: this.searchController })
      .id('discovery-search').width('100%').constraintSize({ minHeight: 48 }).maxLength(120)
      .textFont({ size: '16fp' }).placeholderFont({ size: '16fp' })
      .backgroundColor($r('app.color.timeline_surface_muted')).fontColor($r('app.color.timeline_text_body'))
      .placeholderColor($r('app.color.timeline_text_secondary'))
      .searchButton('搜索', { fontSize: '15fp', fontColor: $r('app.color.timeline_text_primary') })
      .cancelButton({ style: CancelButtonStyle.INPUT })
      .focusBox({ margin: LengthMetrics.vp(-2), strokeColor: ColorMetrics.resourceColor($r('app.color.timeline_text_primary')),
        strokeWidth: LengthMetrics.vp(2) })
      .accessibilityText(this.mode === 1 ? '搜索示例作者' : '搜索本机和演示帖子')
      .onChange((value: string) => this.changeQuery(value))
      .onSubmit((value: string): void => { this.submitQuery(value); this.loadLiveSearch(value); })
  }

  @Builder
  TopicChooser() {
    Column({ space: 6 }) {
      Text('探索话题').fontSize('17fp').fontWeight(FontWeight.Bold).fontColor($r('app.color.timeline_text_primary'))
      Flex({ wrap: FlexWrap.Wrap, space: { main: LengthMetrics.vp(6), cross: LengthMetrics.vp(6) } }) {
        ForEach(this.topics, (topic: string) => {
          Button({ type: ButtonType.Capsule }) {
            Text('# ' + topic).fontSize('14fp').wordBreak(WordBreak.BREAK_WORD)
              .fontColor($r('app.color.timeline_text_body')).accessibilityLevel('no')
          }.id('discovery-topic-' + topic).constraintSize({ minHeight: 48, minWidth: 48, maxWidth: '100%' })
            .padding({ left: 12, right: 12, top: 8, bottom: 8 })
            .backgroundColor($r('app.color.timeline_toolbar_button')).accessibilityText('搜索话题 ' + topic)
            .hoverEffect(HoverEffect.Highlight).onClick(() => this.selectTopic(topic))
        }, (topic: string) => topic)
      }.width('100%')
    }.width('100%').alignItems(HorizontalAlign.Start)
  }

  @Builder
  AuthorRow(author: DiscoveryAuthor) {
    Button({ type: ButtonType.Normal }) {
      Row({ space: 12 }) {
        Text(author.name.substring(0, 1)).width(40).height(40).borderRadius(20).fontSize('20vp')
          .fontWeight(FontWeight.Bold).textAlign(TextAlign.Center)
          .fontColor($r('app.color.timeline_on_avatar')).backgroundColor(author.avatarColor).accessibilityLevel('no')
        Column({ space: 3 }) {
          Text(author.name).width('100%').fontSize('16fp').fontWeight(FontWeight.Bold)
            .fontColor($r('app.color.timeline_text_primary')).wordBreak(WordBreak.BREAK_WORD)
          Text(author.handle).width('100%').fontSize('14fp').fontColor($r('app.color.timeline_text_secondary'))
            .wordBreak(WordBreak.BREAK_WORD)
          Text(`${author.postCount} 条帖子${author.followed ? ' · 已关注' : ''}`).width('100%').fontSize('13fp')
            .fontColor($r('app.color.timeline_text_secondary'))
        }.layoutWeight(1).alignItems(HorizontalAlign.Start)
      }.width('100%').alignItems(VerticalAlign.Top)
    }.id('discovery-author-' + author.id).width('100%').constraintSize({ minHeight: 48 })
      .buttonStyle(ButtonStyleMode.TEXTUAL).hoverEffect(HoverEffect.Highlight)
      .backgroundColor($r('app.color.timeline_surface_muted'))
      .padding(12).borderRadius(14)
      .focusBox({ margin: LengthMetrics.vp(-2), strokeColor: ColorMetrics.resourceColor($r('app.color.timeline_text_primary')),
        strokeWidth: LengthMetrics.vp(2) })
      .accessibilityGroup(true)
      .accessibilityText(`${author.name}，${author.handle}，${author.postCount} 条帖子${author.followed ? '，已关注' : ''}`)
      .accessibilityDescription('查看作者主页').onClick(() => this.onAuthor(author.id))
  }

  @Builder
  EmptyResult() {
    Column({ space: 8 }) {
      Text(this.hasQuery() ? (this.mode === 1 ? '未找到匹配的作者' : '未找到匹配的帖子') :
        (this.mode === 1 ? '暂无示例作者' : '暂无可浏览的帖子'))
        .id('discovery-empty').width('100%').fontSize('17fp').fontWeight(FontWeight.Bold)
        .fontColor($r('app.color.timeline_text_primary'))
      if (this.hasQuery()) {
        Text(this.emptyQueryText()).id('discovery-empty-query')
          .width('100%').wordBreak(WordBreak.BREAK_WORD).fontSize('14fp')
          .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
          .fontColor($r('app.color.timeline_text_secondary')).accessibilityText(this.emptyQueryText())
        Text(this.mode === 1 ? '试试昵称或用户名。' : '试试更短的关键词。')
          .width('100%').fontSize('14fp').fontColor($r('app.color.timeline_text_secondary'))
        Flex({ wrap: FlexWrap.Wrap, space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(4) } }) {
          Button('清除搜索').id('discovery-clear-query').buttonStyle(ButtonStyleMode.TEXTUAL)
            .constraintSize({ minHeight: 48, maxWidth: '100%' }).labelStyle({ maxLines: 2 })
            .fontSize('15fp').fontColor($r('app.color.timeline_text_primary')).onClick(() => this.clearQuery(true))
          Button(this.mode === 1 ? '改搜帖子' : '改搜作者').id('discovery-switch-mode').buttonStyle(ButtonStyleMode.TEXTUAL)
            .constraintSize({ minHeight: 48, maxWidth: '100%' }).labelStyle({ maxLines: 2 })
            .fontSize('15fp').fontColor($r('app.color.timeline_text_body'))
            .onClick(() => { this.focusSearch(); this.selectMode(this.mode === 1 ? 0 : 1); })
        }.width('100%')
      } else {
        Text(this.mode === 0 && this.topics.length > 0 ? '可从上方话题开始探索。' : '可切换上方分类，查看其他本机内容。')
          .width('100%').fontSize('14fp').fontColor($r('app.color.timeline_text_secondary'))
      }
    }.width('100%').alignItems(HorizontalAlign.Start).padding(14).borderRadius(14)
      .backgroundColor($r('app.color.timeline_surface_muted'))
  }

  private queryOfficialHandle(): string {
    const cleaned = this.query.trim().replace(/^@/, '');
    return /^[A-Za-z0-9_.]{2,30}$/.test(cleaned) ? cleaned : '';
  }

  @Builder
  NativeAuthorRow(user: NativeRecommendedUser) {
    Button({ type: ButtonType.Normal }) {
      Column({ space: 4 }) {
        Flex({ wrap: FlexWrap.Wrap, alignItems: ItemAlign.Center,
          space: { main: LengthMetrics.vp(6), cross: LengthMetrics.vp(4) } }) {
          Text(user.fullName || user.username).fontSize('16fp').fontWeight(FontWeight.Bold)
            .fontColor($r('app.color.timeline_text_primary')).wordBreak(WordBreak.BREAK_WORD)
          if (user.isVerified) {
            Text('已认证').fontSize('11fp').fontWeight(FontWeight.Medium)
              .fontColor(onAccentColorResource(this.themeAccent))
              .backgroundColor(accentColorResource(this.themeAccent))
              .padding({ left: 6, right: 6, top: 2, bottom: 2 }).borderRadius(8)
          }
        }.width('100%')
        Text('@' + user.username).width('100%').fontSize('14fp')
          .fontColor($r('app.color.timeline_text_secondary')).wordBreak(WordBreak.BREAK_WORD)
        Text(`${user.followerCount} 位粉丝`).width('100%').fontSize('13fp')
          .fontColor($r('app.color.timeline_text_secondary'))
      }.width('100%').alignItems(HorizontalAlign.Start)
    }.id('discovery-native-author-' + user.userId).width('100%').constraintSize({ minHeight: 48 })
      .buttonStyle(ButtonStyleMode.TEXTUAL).hoverEffect(HoverEffect.Highlight)
      .backgroundColor($r('app.color.timeline_surface_muted'))
      .padding(12).borderRadius(14)
      .focusBox({ margin: LengthMetrics.vp(-2), strokeColor: ColorMetrics.resourceColor($r('app.color.timeline_text_primary')),
        strokeWidth: LengthMetrics.vp(2) })
      .accessibilityGroup(true)
      .accessibilityText(`${user.fullName || user.username}，@${user.username}${user.isVerified ? '，已认证' : ''}，${user.followerCount} 位粉丝`)
      .accessibilityDescription('查看 Threads 作者主页')
      .onClick((): void => { this.searchController.stopEditing(); this.onOpenOfficialAuthor(user.username); })
  }

  @Builder
  RecommendedCreatorsHeader() {
    Column({ space: 8 }) {
      Text('为你推荐 Threads 创作者').fontSize('17fp').fontWeight(FontWeight.Bold)
        .fontColor($r('app.color.timeline_text_primary'))
      if (this.recommendedLoading) {
        Row({ space: 8 }) {
          LoadingProgress().width(20).height(20).color(accentColorResource(this.themeAccent)).accessibilityLevel('no')
          Text('正在加载推荐创作者…').fontSize('14fp').fontColor($r('app.color.timeline_text_secondary'))
        }
      } else if (this.recommendedNotice.length > 0) {
        Text(this.recommendedNotice).width('100%').fontSize('14fp')
          .fontColor($r('app.color.timeline_text_secondary'))
      }
    }.width('100%').alignItems(HorizontalAlign.Start)
  }

  @Builder
  LiveSearchStatus() {
    Column({ space: 8 }) {
      Text('Threads 实时搜索结果').id('discovery-live-results').width('100%').fontSize('17fp')
        .fontWeight(FontWeight.Bold).fontColor($r('app.color.timeline_text_primary'))
      if (this.liveSearchLoading) {
        Row({ space: 8 }) {
          LoadingProgress().width(20).height(20).color(accentColorResource(this.themeAccent)).accessibilityLevel('no')
          Text('正在搜索 Threads…').fontSize('14fp').fontColor($r('app.color.timeline_text_secondary'))
        }
      } else if (!this.sessionLoggedIn || this.liveSearchPage.loginRequired) {
        Text('请先登录 Threads 账号以查看实时搜索结果。').width('100%').fontSize('14fp')
          .fontColor($r('app.color.timeline_text_secondary'))
      } else if (this.liveSearchPage.error.length > 0) {
        Text(this.liveSearchPage.error).width('100%').fontSize('14fp')
          .fontColor($r('app.color.timeline_text_secondary'))
      } else if (this.liveSearchPage.users.length === 0 && this.liveSearchPage.posts.length === 0) {
        Text('未找到匹配的 Threads 用户或帖子，试试其他关键词。').width('100%').fontSize('14fp')
          .fontColor($r('app.color.timeline_text_secondary'))
      } else {
        Text(`${this.liveSearchPage.users.length} 位匹配用户 · ${this.liveSearchPage.posts.length} 条帖子`)
          .width('100%').fontSize('14fp').fontColor($r('app.color.timeline_text_secondary'))
      }
    }.width('100%').alignItems(HorizontalAlign.Start)
  }

  @Builder
  LiveSearchPostCard(post: PublicPost) {
    Column({ space: 4 }) {
      Button('@' + post.username, { type: ButtonType.Normal })
        .id('discovery-live-post-author-' + post.id).width('100%').constraintSize({ minHeight: 48 })
        .buttonStyle(ButtonStyleMode.TEXTUAL).hoverEffect(HoverEffect.Highlight).padding({ left: 0, right: 0 })
        .fontSize('15fp').fontWeight(FontWeight.Bold).fontColor($r('app.color.timeline_text_primary'))
        .focusBox({ margin: LengthMetrics.vp(-2), strokeColor: ColorMetrics.resourceColor($r('app.color.timeline_text_primary')),
          strokeWidth: LengthMetrics.vp(2) })
        .accessibilityText('查看 @' + post.username + ' 的 Threads 主页')
        .onClick((): void => { this.searchController.stopEditing(); this.onOpenOfficialAuthor(post.username); })
      Button({ type: ButtonType.Normal }) {
        Text(post.text || '查看 Threads 媒体帖子').width('100%').fontSize('15fp')
          .fontColor($r('app.color.timeline_text_body')).wordBreak(WordBreak.BREAK_WORD)
          .maxLines(5).textOverflow({ overflow: TextOverflow.Ellipsis }).accessibilityLevel('no')
      }.id('discovery-live-post-' + post.id).width('100%').constraintSize({ minHeight: 48 })
        .buttonStyle(ButtonStyleMode.TEXTUAL).hoverEffect(HoverEffect.Highlight).padding({ left: 0, right: 0, top: 4, bottom: 8 })
        .focusBox({ margin: LengthMetrics.vp(-2), strokeColor: ColorMetrics.resourceColor($r('app.color.timeline_text_primary')),
          strokeWidth: LengthMetrics.vp(2) })
        .accessibilityText('@' + post.username + '，' + (post.text || 'Threads 媒体帖子'))
        .accessibilityDescription('查看 Threads 帖子详情')
        .onClick((): void => { this.searchController.stopEditing(); this.onOpenOfficialPost(post); })
    }.width('100%').alignItems(HorizontalAlign.Start).padding(12).borderRadius(14)
      .backgroundColor($r('app.color.timeline_surface_muted'))
  }

  @Builder
  OfficialCreatorsStrip() {
    Column({ space: 8 }) {
      Text('热门 Threads 创作者').fontSize('17fp').fontWeight(FontWeight.Bold)
        .fontColor($r('app.color.timeline_text_primary'))
      Flex({ wrap: FlexWrap.Wrap, space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(8) } }) {
        ForEach(OFFICIAL_DISCOVERY_HANDLES, (handle: string) => {
          Button('@' + handle, { type: ButtonType.Capsule })
            .id('discovery-official-' + handle).constraintSize({ minHeight: 48 })
            .hoverEffect(HoverEffect.Highlight)
            .padding({ left: 16, right: 16, top: 8, bottom: 8 })
            .fontSize('14fp').fontWeight(FontWeight.Medium)
            .fontColor(onAccentColorResource(this.themeAccent))
            .backgroundColor(accentColorResource(this.themeAccent))
            .onClick(() => { this.searchController.stopEditing(); this.onOpenOfficialAuthor(handle); })
        }, (handle: string) => handle)
      }.width('100%')
    }.width('100%').alignItems(HorizontalAlign.Start)
  }

  @Builder
  SearchScope() {
    Column({ space: 8 }) {
      if (this.hasQuery()) {
        Button('搜实时 Threads').id('discovery-live-search').width('100%').constraintSize({ minHeight: 48 })
          .fontSize('15fp').fontWeight(FontWeight.Medium).labelStyle({ maxLines: 2 })
          .fontColor(onAccentColorResource(this.themeAccent))
          .backgroundColor(accentColorResource(this.themeAccent)).borderRadius(14)
          .enabled(!this.liveSearchLoading || this.query.trim() !== this.liveSearchQuery)
          .focusBox({ margin: LengthMetrics.vp(-2), strokeColor: ColorMetrics.resourceColor($r('app.color.timeline_text_primary')),
            strokeWidth: LengthMetrics.vp(2) })
          .accessibilityDescription('搜索 Threads 实时用户与帖子，需要登录账号')
          .onClick((): void => { this.submitQuery(this.query); this.loadLiveSearch(this.query); })
        if (!this.sessionLoggedIn) {
          Text('登录 Threads 后可搜索实时用户与帖子。').width('100%').fontSize('13fp')
            .fontColor($r('app.color.timeline_text_secondary'))
        }
      }
      if (this.queryOfficialHandle().length > 0) {
        Button('直达 @' + this.queryOfficialHandle() + ' 的 Threads 主页')
          .id('discovery-open-official-handle').width('100%').constraintSize({ minHeight: 48 })
          .fontSize('15fp').fontWeight(FontWeight.Medium)
          .fontColor(onAccentColorResource(this.themeAccent))
          .backgroundColor(accentColorResource(this.themeAccent)).borderRadius(14)
          .onClick(() => { this.searchController.stopEditing(); this.onOpenOfficialAuthor(this.queryOfficialHandle()); })
      }
      TabSegmentButtonV2({ items: this.segments, selectedIndex: this.mode, itemMaxFontScale: 2,
        itemMinHeight: LengthMetrics.vp(48), $selectedIndex: (value: number) => this.selectMode(value) })
        .id('discovery-mode').width('100%').constraintSize({ maxWidth: this.fontScale >= 1.4 ? 640 : 280 })
      Text(this.mode === 1 ? '搜索创作者昵称或输入 @用户名 直达 Threads 主页' :
        '搜索帖子、话题，或点按下方热门创作者浏览 Threads 实时内容')
        .width('100%').fontSize('13fp').fontColor($r('app.color.timeline_text_secondary'))
      this.status()
      if (!this.hasQuery()) {
        this.OfficialCreatorsStrip()
      }
      if (!this.hasQuery() && this.mode === 0 && this.topics.length > 0) {
        this.TopicChooser()
      }
    }.width('100%').alignItems(HorizontalAlign.Start).padding({ top: 2, bottom: 4 })
  }

  @Builder
  ResultsHeader() {
    Flex({ wrap: FlexWrap.Wrap, alignItems: ItemAlign.Center, justifyContent: FlexAlign.SpaceBetween,
      space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(4) } }) {
      Text(this.mode === 1 ? (this.hasQuery() ? `${this.authors.length} 位匹配作者` : '推荐作者') :
        (this.hasQuery() ? '帖子搜索结果' : '精选内容'))
        .fontSize('17fp').fontWeight(FontWeight.Bold).fontColor($r('app.color.timeline_text_primary'))
      if (this.hasQuery()) {
        Button('清除搜索').id('discovery-clear-results').buttonStyle(ButtonStyleMode.TEXTUAL)
          .constraintSize({ minHeight: 48 }).fontSize('15fp').fontColor($r('app.color.timeline_text_primary'))
          .onClick(() => this.clearQuery(false))
      }
    }.width('100%')
  }

  @Builder
  PublicContentLink() {
    Column({ space: 4 }) {
      Divider().strokeWidth(0.5).color($r('app.color.timeline_border'))
      Button({ type: ButtonType.Normal }) {
        Text('Threads 公开作者 · 原生阅读').fontSize('14fp').wordBreak(WordBreak.BREAK_WORD)
          .fontColor($r('app.color.timeline_text_primary')).accessibilityLevel('no')
      }.id('discovery-public-threads').buttonStyle(ButtonStyleMode.NORMAL).constraintSize({ minHeight: 48 })
        .padding({ left: 8, right: 8, top: 8, bottom: 8 }).accessibilityText('Threads 公开作者，原生阅读')
        .onClick(() => { this.searchController.stopEditing(); this.onPublicThreads(); })
    }.width('100%').alignItems(HorizontalAlign.Start)
  }

  build() {
    Column() {
      Column({ space: 8 }) {
        Text('发现').width('100%').fontSize('28fp').fontWeight(FontWeight.Bold)
          .fontColor($r('app.color.timeline_text_primary'))
        this.SearchField()
        List({ scroller: this.resultScroller, space: 10 }) {
          ListItem() { this.SearchScope() }
          if (!this.hasQuery() && this.sessionLoggedIn) {
            ListItem() { this.RecommendedCreatorsHeader() }
            ForEach(this.recommendedUsers, (user: NativeRecommendedUser): void => {
              ListItem() { this.NativeAuthorRow(user) }
            }, (user: NativeRecommendedUser): string => user.userId)
          }
          if (this.hasQuery() && this.liveSearchQuery === this.query.trim()) {
            ListItem() { this.LiveSearchStatus() }
            if (!this.liveSearchLoading && this.sessionLoggedIn && !this.liveSearchPage.loginRequired &&
              this.liveSearchPage.error.length === 0) {
              ForEach(this.liveSearchPage.users, (user: NativeRecommendedUser): void => {
                ListItem() { this.NativeAuthorRow(user) }
              }, (user: NativeRecommendedUser): string => user.userId)
              ForEach(this.liveSearchPage.posts, (post: PublicPost): void => {
                ListItem() { this.LiveSearchPostCard(post) }
              }, (post: PublicPost): string => post.id)
            }
          }
          if (!this.hasQuery()) {
            ListItem() { this.PublicContentLink() }
          }
          if (this.hasResults()) {
            ListItem() { this.ResultsHeader() }
            if (this.mode === 1) {
              ForEach(this.authors, (author: DiscoveryAuthor) => {
                ListItem() { this.AuthorRow(author) }
              }, (author: DiscoveryAuthor) => `${author.id}:${author.followed}:${author.postCount}`)
            } else {
              this.posts()
            }
          } else {
            ListItem() { this.EmptyResult() }
          }
          if (this.hasQuery()) {
            ListItem() { this.PublicContentLink() }
          }
        }.id('discovery-results').width('100%').layoutWeight(1).scrollBar(BarState.Auto).padding({ bottom: 16 })
      }.width('100%').height('100%').constraintSize({ maxWidth: 640 }).alignItems(HorizontalAlign.Start)
        .padding({ left: 18, right: 18, top: 10 })
    }.width('100%').height('100%').alignItems(HorizontalAlign.Center)
      .backgroundColor($r('app.color.timeline_surface'))
      .onKeyEvent((event: KeyEvent): void => {
        if (event.type === KeyType.Down && event.keyCode === KeyCode.KEYCODE_ESCAPE && this.query.length > 0) {
          this.clearQuery(false);
          event.stopPropagation();
        }
      })
  }
}
