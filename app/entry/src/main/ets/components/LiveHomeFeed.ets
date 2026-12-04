import { MotionStyle, ThemeAccent, accentColorResource, motionPresetOf, onAccentColorResource } from '../model/AppearanceConfig';
import { PublicPost, PublicPostPage } from '../model/ThreadsReader';
import { OfficialAccountFeedPage, OfficialProfilePage, requestOfficialAccountFeed, requestOfficialProfile } from '../model/OfficialThreadsReader';
import { fetchNativeAccountFeed } from '../model/ThreadsNativeClient';
import { SESSION_LOGGED_IN_KEY } from '../model/ThreadsSessionManager';
import { requestDirectThreadsPostsAll } from '../model/ThreadsFederation';
import { LiveThreadsCard } from './LiveThreadsCard';

type LiveFeedChannel = 'all' | 'threads' | 'mosseri' | 'zuck';
type LiveFeedSourceMode = 'native_account' | 'account' | 'official' | 'federated';

interface LiveChannelOption {
  id: LiveFeedChannel;
  label: string;
}

const LIVE_FEED_CHANNELS: LiveChannelOption[] = [
  { id: 'all', label: '精选实时' },
  { id: 'threads', label: '@threads' },
  { id: 'mosseri', label: '@mosseri' },
  { id: 'zuck', label: '@zuck' }
];
const LIVE_FEED_SKELETON_IDS: number[] = [1, 2, 3];

function liveHomePostKey(post: PublicPost): string {
  return post.permalink || `${post.username}:${post.id}`;
}

function mergeLiveHomePosts(existing: PublicPost[], incoming: PublicPost[], sortNewest: boolean): PublicPost[] {
  const merged: PublicPost[] = existing.slice();
  const seen: Set<string> = new Set<string>(merged.map((post: PublicPost): string => liveHomePostKey(post)));
  for (const post of incoming) {
    const key: string = liveHomePostKey(post);
    if (!seen.has(key)) { seen.add(key); merged.push(post); }
  }
  if (sortNewest) {
    merged.sort((left: PublicPost, right: PublicPost): number => {
      const leftTime: number = Date.parse(left.timestamp);
      const rightTime: number = Date.parse(right.timestamp);
      if (Number.isFinite(leftTime) && Number.isFinite(rightTime) && leftTime !== rightTime) {
        return rightTime - leftTime;
      }
      if (Number.isFinite(leftTime) !== Number.isFinite(rightTime)) {
        return Number.isFinite(leftTime) ? -1 : 1;
      }
      return liveHomePostKey(left).localeCompare(liveHomePostKey(right));
    });
  }
  return merged;
}

@Component
export struct LiveHomeFeed {
  @Prop @Watch('onFollowingChanged') followingOnly: boolean = false;
  @Prop themeAccent: ThemeAccent = 'ink';
  @Prop motionStyle: MotionStyle = 'fluid';
  @Prop likedKeys: string[] = [];
  @Prop savedKeys: string[] = [];
  @Prop repostedKeys: string[] = [];
  @Prop localPostCount: number = 0;
  @Prop actionNotice: string = '';
  @StorageProp(SESSION_LOGGED_IN_KEY) @Watch('onSessionChanged') private sessionLoggedIn: boolean = false;
  onOpenPost: (post: PublicPost) => void = (_post: PublicPost): void => {};
  onOpenAuthor: (username: string) => void = (_username: string): void => {};
  onToggleLike: (post: PublicPost) => void = (_post: PublicPost): void => {};
  onToggleSave: (post: PublicPost) => void = (_post: PublicPost): void => {};
  onToggleRepost: (post: PublicPost) => void = (_post: PublicPost): void => {};
  onQuote: (post: PublicPost) => void = (_post: PublicPost): void => {};
  onShare: (post: PublicPost) => void = (_post: PublicPost): void => {};
  onOpenLogin: () => void = (): void => {};
  onOpenCompose: () => void = (): void => {};
  onOpenProfile: () => void = (): void => {};
  @State private channel: LiveFeedChannel = 'all';
  @State private posts: PublicPost[] = [];
  @State private nextCursor: string = '';
  @State private paginationSource: string = '';
  @State private sourceMode: LiveFeedSourceMode = 'account';
  @State private loading: boolean = false;
  @State private refreshing: boolean = false;
  @State private needsLogin: boolean = false;
  @State private loginDismissed: boolean = false;
  @State private errorNotice: string = '';
  @State private statusLabel: string = '';
  private requestVersion: number = 0;
  private mounted: boolean = false;
  private readonly feedScroller: Scroller = new Scroller();

  aboutToAppear(): void {
    this.mounted = true;
    this.loadFeed(false, false);
  }

  aboutToDisappear(): void {
    this.mounted = false;
    this.requestVersion += 1;
  }

  private onFollowingChanged(): void {
    if (!this.mounted) { return; }
    this.requestVersion += 1;
    this.loading = false;
    this.refreshing = false;
    this.posts = [];
    this.nextCursor = '';
    this.paginationSource = '';
    this.loadFeed(false, false);
  }

  private onSessionChanged(): void {
    if (!this.mounted) { return; }
    this.loginDismissed = false;
    this.requestVersion += 1;
    this.loading = false;
    this.refreshing = false;
    this.posts = [];
    this.nextCursor = '';
    this.paginationSource = '';
    this.loadFeed(false, false);
  }

  private switchChannel(next: LiveFeedChannel): void {
    if (next === this.channel) { return; }
    this.channel = next;
    this.requestVersion += 1;
    this.loading = false;
    this.refreshing = false;
    this.posts = [];
    this.nextCursor = '';
    this.paginationSource = '';
    this.errorNotice = '';
    this.statusLabel = '';
    this.loadFeed(false, false);
  }

  private async loadFeed(append: boolean, fromPull: boolean): Promise<void> {
    if (this.loading && !fromPull) { return; }
    if (append && !this.nextCursor) { return; }
    const current: number = ++this.requestVersion;
    this.loading = true;
    if (fromPull) { this.refreshing = true; }
    if (!append) { this.errorNotice = ''; }
    try {
      if (append) {
        await this.loadNextPage(current);
      } else if (this.channel === 'all') {
        await this.loadAllChannels(current);
      } else {
        await this.loadCreatorChannel(current);
      }
    } catch (_error) {
      if (current === this.requestVersion) {
        if (append) { this.errorNotice = '下一页暂时无法读取，请稍后重试。'; }
        else { this.errorNotice = '暂时无法连接 Threads 实时流，请检查网络或打开官方网页登录。'; }
      }
    } finally {
      if (current === this.requestVersion) {
        this.loading = false;
        this.refreshing = false;
      }
    }
  }

  private async loadAllChannels(current: number): Promise<void> {
    const variant = this.followingOnly ? 'following' : 'for_you';
    if (this.sessionLoggedIn) {
      const nativeAccount: OfficialAccountFeedPage = await fetchNativeAccountFeed(variant, '', '');
      if (current !== this.requestVersion) { return; }
      if (nativeAccount.posts.length > 0) {
        this.posts = mergeLiveHomePosts([], nativeAccount.posts, false);
        this.sourceMode = 'native_account';
        this.needsLogin = nativeAccount.pagination === 'login_required';
        this.nextCursor = nativeAccount.nextCursor;
        this.paginationSource = nativeAccount.paginationSource;
        this.statusLabel = this.followingOnly ? '已直连账号关注流' : '已直连账号为你流';
        this.errorNotice = nativeAccount.error;
        return;
      }
    }
    const account: OfficialAccountFeedPage = await requestOfficialAccountFeed(variant, '', '');
    if (current !== this.requestVersion) { return; }
    if (account.posts.length > 0) {
      this.posts = mergeLiveHomePosts([], account.posts, false);
      this.sourceMode = 'account';
      this.needsLogin = account.pagination === 'login_required';
      this.nextCursor = account.nextCursor;
      this.paginationSource = account.paginationSource;
      this.statusLabel = this.followingOnly ? '已同步账号关注流' : '已同步账号为你流';
      this.errorNotice = account.error;
      return;
    }
    this.needsLogin = true;
    const officialRows: OfficialProfilePage[] = await Promise.all([
      requestOfficialProfile('threads'), requestOfficialProfile('mosseri')
    ]);
    if (current !== this.requestVersion) { return; }
    const officialPosts: PublicPost[] = [];
    for (const page of officialRows) {
      for (const post of page.posts) { officialPosts.push(post); }
    }
    if (officialPosts.length > 0) {
      this.posts = mergeLiveHomePosts([], officialPosts, true);
      this.sourceMode = 'official';
      this.nextCursor = '';
      this.paginationSource = '';
      this.statusLabel = '实时官方公开流';
      this.errorNotice = '';
      return;
    }
    const federatedRows: PublicPostPage[] = await Promise.all([
      requestDirectThreadsPostsAll('threads', ''), requestDirectThreadsPostsAll('mosseri', '')
    ]);
    if (current !== this.requestVersion) { return; }
    const federatedPosts: PublicPost[] = [];
    for (const page of federatedRows) {
      for (const post of page.posts) { federatedPosts.push(post); }
    }
    if (federatedPosts.length > 0) {
      this.posts = mergeLiveHomePosts([], federatedPosts, true);
      this.sourceMode = 'federated';
      this.nextCursor = '';
      this.paginationSource = '';
      this.statusLabel = '实时直连公开流';
      this.errorNotice = '';
    } else {
      this.posts = [];
      this.nextCursor = '';
      this.paginationSource = '';
      this.sourceMode = 'federated';
      this.errorNotice = '暂时无法连接 Threads 实时流，请检查网络或打开官方网页登录。';
    }
  }

  private async loadCreatorChannel(current: number): Promise<void> {
    const official: OfficialProfilePage = await requestOfficialProfile(this.channel);
    if (current !== this.requestVersion) { return; }
    if (official.posts.length > 0 && !official.error) {
      this.posts = mergeLiveHomePosts([], official.posts, false);
      this.sourceMode = 'official';
      this.nextCursor = '';
      this.paginationSource = '';
      this.statusLabel = 'Threads 官方公开主页 · @' + this.channel;
      this.errorNotice = '';
      return;
    }
    const page: PublicPostPage = await requestDirectThreadsPostsAll(this.channel, '');
    if (current !== this.requestVersion) { return; }
    this.posts = mergeLiveHomePosts([], page.posts, false);
    this.sourceMode = 'federated';
    this.nextCursor = page.nextCursor;
    this.paginationSource = '';
    this.statusLabel = 'Threads 联邦公开主页 · @' + this.channel;
    this.errorNotice = page.error || (this.posts.length === 0 ? official.error : '');
  }

  private async loadNextPage(current: number): Promise<void> {
    if (this.sourceMode === 'native_account') {
      const variant = this.followingOnly ? 'following' : 'for_you';
      const page: OfficialAccountFeedPage = await fetchNativeAccountFeed(
        variant, this.nextCursor, this.paginationSource);
      if (current !== this.requestVersion) { return; }
      if (page.error) {
        this.errorNotice = page.error;
        if (page.pagination === 'login_required') {
          this.needsLogin = true;
          this.nextCursor = '';
          this.paginationSource = '';
        }
        return;
      }
      this.posts = mergeLiveHomePosts(this.posts, page.posts, false);
      this.nextCursor = page.nextCursor;
      this.paginationSource = page.paginationSource;
      this.errorNotice = '';
      this.needsLogin = page.pagination === 'login_required';
      return;
    }
    if (this.sourceMode === 'account') {
      const variant = this.followingOnly ? 'following' : 'for_you';
      const page: OfficialAccountFeedPage = await requestOfficialAccountFeed(
        variant, this.nextCursor, this.paginationSource);
      if (current !== this.requestVersion) { return; }
      if (page.error) {
        this.errorNotice = page.error;
        if (page.pagination === 'login_required') {
          this.needsLogin = true;
          this.nextCursor = '';
          this.paginationSource = '';
        }
        return;
      }
      this.posts = mergeLiveHomePosts(this.posts, page.posts, false);
      this.nextCursor = page.nextCursor;
      this.paginationSource = page.paginationSource;
      this.errorNotice = '';
      this.needsLogin = page.pagination === 'login_required';
      return;
    }
    if (this.sourceMode === 'federated' && this.channel !== 'all') {
      const page: PublicPostPage = await requestDirectThreadsPostsAll(this.channel, this.nextCursor);
      if (current !== this.requestVersion) { return; }
      this.posts = mergeLiveHomePosts(this.posts, page.posts, false);
      this.nextCursor = page.nextCursor;
      this.errorNotice = page.error;
    }
  }

  @Builder
  ChannelChoice(item: LiveChannelOption) {
    Button(item.label).id('live-channel-' + item.id).buttonStyle(ButtonStyleMode.TEXTUAL)
      .constraintSize({ minHeight: 48 }).padding({ left: 16, right: 16 })
      .backgroundColor(this.channel === item.id ? accentColorResource(this.themeAccent) :
        $r('app.color.timeline_surface_muted'))
      .fontColor(this.channel === item.id ? onAccentColorResource(this.themeAccent) :
        $r('app.color.timeline_text_primary'))
      .animation({ duration: motionPresetOf(this.motionStyle).durationMs, curve: Curve.EaseOut })
      .onClick((): void => { this.switchChannel(item.id); })
  }

  @Builder
  LoginCard() {
    Column({ space: 8 }) {
      Text('连接 Threads 账号').width('100%').fontSize('16fp').fontWeight(FontWeight.Bold)
        .fontColor($r('app.color.timeline_text_primary'))
      Text('登录后即可同步个性化为你、关注中与互动通知').width('100%').maxLines(1)
        .textOverflow({ overflow: TextOverflow.Ellipsis }).fontSize('13fp')
        .fontColor($r('app.color.timeline_text_secondary'))
      Row({ space: 8 }) {
        Button('登录 Threads').id('live-home-login').buttonStyle(ButtonStyleMode.TEXTUAL)
          .constraintSize({ minHeight: 48 }).backgroundColor(accentColorResource(this.themeAccent))
          .fontColor(onAccentColorResource(this.themeAccent)).onClick((): void => { this.onOpenLogin(); })
        Button('稍后').id('live-home-login-dismiss').buttonStyle(ButtonStyleMode.TEXTUAL)
          .constraintSize({ minHeight: 48 }).fontColor($r('app.color.timeline_text_secondary'))
          .onClick((): void => { this.loginDismissed = true; })
      }.width('100%')
    }.width('100%').alignItems(HorizontalAlign.Start).padding(14)
      .backgroundColor($r('app.color.timeline_surface_muted')).borderRadius(16)
  }

  @Builder
  SkeletonCard() {
    Row({ space: 12 }) {
      Circle().width(40).height(40).fill($r('app.color.timeline_surface_muted'))
      Column({ space: 8 }) {
        Row({ space: 8 }) {
          Column().width(112).height(13).borderRadius(7).backgroundColor($r('app.color.timeline_surface_muted'))
          Column().width(45).height(12).borderRadius(6).backgroundColor($r('app.color.timeline_surface_muted'))
        }.width('100%')
        Column().width('100%').height(14).borderRadius(7).backgroundColor($r('app.color.timeline_surface_muted'))
        Column().width('68%').height(14).borderRadius(7).backgroundColor($r('app.color.timeline_surface_muted'))
        Column().width(96).height(12).borderRadius(6).backgroundColor($r('app.color.timeline_surface_muted'))
      }.layoutWeight(1).alignItems(HorizontalAlign.Start)
    }.width('100%').padding({ top: 12, bottom: 12 })
  }

  @Builder
  RecoveryCard() {
    Column({ space: 10 }) {
      Text(this.errorNotice).id('live-home-error').width('100%').fontSize('15fp')
        .wordBreak(WordBreak.BREAK_WORD).fontColor($r('app.color.timeline_text_body'))
      Row({ space: 8 }) {
        Button('重新加载').id('live-home-retry').buttonStyle(ButtonStyleMode.TEXTUAL)
          .constraintSize({ minHeight: 48 }).backgroundColor(accentColorResource(this.themeAccent))
          .fontColor(onAccentColorResource(this.themeAccent)).enabled(!this.loading)
          .onClick((): void => { this.loadFeed(false, false); })
        Button('打开官方网页').id('live-home-open-web').buttonStyle(ButtonStyleMode.TEXTUAL)
          .constraintSize({ minHeight: 48 }).fontColor(accentColorResource(this.themeAccent))
          .onClick((): void => { this.onOpenLogin(); })
      }.width('100%')
    }.width('100%').alignItems(HorizontalAlign.Center).padding(16)
      .backgroundColor($r('app.color.timeline_surface_muted')).borderRadius(18)
  }

  @Builder
  FeedFooter() {
    Column({ space: 10 }) {
      if (this.errorNotice && this.posts.length > 0) {
        Text(this.errorNotice).id('live-home-append-error').width('100%').fontSize('13fp')
          .fontColor($r('app.color.timeline_text_secondary'))
      }
      if (this.nextCursor.length > 0) {
        Button(this.loading ? '加载中…' : '加载更多').id('live-home-more')
          .buttonStyle(ButtonStyleMode.TEXTUAL).constraintSize({ minHeight: 48 })
          .fontColor(accentColorResource(this.themeAccent)).enabled(!this.loading)
          .onClick((): void => { this.loadFeed(true, false); })
      } else if (this.statusLabel) {
        Text(this.statusLabel + ' · 已展示最新内容').id('live-home-status')
          .width('100%').fontSize('13fp').textAlign(TextAlign.Center)
          .fontColor($r('app.color.timeline_text_secondary'))
      }
      if (this.localPostCount > 0) {
        Button('查看我的 ' + this.localPostCount + ' 条本机帖').id('live-home-local-posts')
          .buttonStyle(ButtonStyleMode.TEXTUAL).constraintSize({ minHeight: 48 })
          .backgroundColor($r('app.color.timeline_surface_muted'))
          .fontColor($r('app.color.timeline_text_primary')).onClick((): void => { this.onOpenProfile(); })
      }
    }.width('100%').alignItems(HorizontalAlign.Center).padding({ top: 8, bottom: 20 })
  }

  build() {
    Refresh({ refreshing: $$this.refreshing }) {
      List({ scroller: this.feedScroller }) {
        ListItem() {
          Scroll() {
            Row({ space: 8 }) {
              ForEach(LIVE_FEED_CHANNELS, (item: LiveChannelOption): void => {
                this.ChannelChoice(item)
              }, (item: LiveChannelOption): string => item.id)
            }.padding({ left: 16, right: 16, top: 8, bottom: 8 })
          }.width('100%').scrollable(ScrollDirection.Horizontal).scrollBar(BarState.Off)
        }
        if (this.actionNotice.length > 0) {
          ListItem() {
            Text(this.actionNotice).id('live-home-action-notice').width('100%').fontSize('13fp')
              .fontColor($r('app.color.timeline_text_primary')).padding(12).borderRadius(12)
              .backgroundColor($r('app.color.timeline_surface_muted')).wordBreak(WordBreak.BREAK_WORD)
          }.padding({ left: 16, right: 16, top: 4, bottom: 4 })
        }
        if (this.needsLogin && !this.loginDismissed && !this.sessionLoggedIn) {
          ListItem() {
            this.LoginCard()
          }.padding({ left: 16, right: 16, top: 4, bottom: 8 })
        }
        if (this.loading && this.posts.length === 0) {
          ForEach(LIVE_FEED_SKELETON_IDS, (item: number): void => {
            ListItem() {
              this.SkeletonCard()
            }.padding({ left: 16, right: 16 })
          }, (item: number): string => 'live-home-skeleton-' + item)
        }
        if (this.errorNotice && this.posts.length === 0 && !this.loading) {
          ListItem() {
            this.RecoveryCard()
          }.padding({ left: 16, right: 16, top: 12, bottom: 12 })
        }
        ForEach(this.posts, (item: PublicPost): void => {
          ListItem() {
            LiveThreadsCard({ post: item, themeAccent: this.themeAccent, motionStyle: this.motionStyle,
              liked: this.likedKeys.includes(item.id), saved: this.savedKeys.includes(item.id),
              reposted: this.repostedKeys.includes(item.id),
              onOpenPost: this.onOpenPost, onOpenAuthor: this.onOpenAuthor,
              onToggleLike: this.onToggleLike, onToggleSave: this.onToggleSave, onShare: this.onShare,
              onToggleRepost: (): void => { this.onToggleRepost(item); },
              onQuote: (): void => { this.onQuote(item); } })
          }.padding({ left: 16, right: 16 })
        }, (item: PublicPost): string => item.id + ':' + item.permalink)
        if (this.posts.length > 0 && (this.nextCursor || this.statusLabel || this.localPostCount > 0 || this.errorNotice)) {
          ListItem() {
            this.FeedFooter()
          }.padding({ left: 16, right: 16 })
        }
      }.id('home-feed').width('100%').height('100%').scrollBar(BarState.Auto)
    }.width('100%').height('100%').onRefreshing((): void => { this.loadFeed(false, true); })
  }
}
