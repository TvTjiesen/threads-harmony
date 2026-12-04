import { ColorMetrics, LengthMetrics, SegmentButtonV2Items, TabSegmentButtonV2 } from '@kit.ArkUI';
import {
  emptyIdentity, IDENTITY_BIO_LIMIT, IDENTITY_NAME_LIMIT, identityLength, LocalIdentity, normalizeIdentity
} from '../model/LocalIdentity';
import { accentColorResource, MotionStyle, motionPresetOf, onAccentColorResource, ThemeAccent } from '../model/AppearanceConfig';
import { PublicPost } from '../model/ThreadsReader';
import { OfficialAccountProfilePage } from '../model/OfficialThreadsReader';
import { fetchNativeAuthorPosts, fetchNativeProfileReplies, fetchNativeFollowers, fetchNativeFollowing,
  mutateNativeDeletePost, NativeFollowListPage, NativeRecommendedUser, NativeWriteResult } from '../model/ThreadsNativeClient';
import { formatThreadsRelativeTime } from './LiveThreadsCard';
import { FollowListSheet } from './FollowListSheet';

const PROFILE_MAX_WIDTH = 640;

@Component
export struct LibraryHub {
  @Prop identity: LocalIdentity = emptyIdentity();
  @Prop mode: number = 0;
  @Prop mediaMode: number = 0;
  @Prop themeAccent: ThemeAccent = 'ink';
  @Prop motionStyle: MotionStyle = 'fluid';
  @Prop postCount: number = 0;
  @Prop savedCount: number = 0;
  @Prop likedCount: number = 0;
  @Prop @Watch('sessionChanged') sessionLoggedIn: boolean = false;
  @Prop sessionUsername: string = '';
  @Prop sessionFollowers: number = 0;
  private readonly mediaFilters: SegmentButtonV2Items = new SegmentButtonV2Items([
    { text: '全部' }, { text: '图片' }, { text: '视频' }
  ]);
  onMediaMode: (value: number) => void = (_value: number): void => {};
  @Prop hasItems: boolean = false;
  @Prop busy: boolean = false;
  @Prop canRetryRead: boolean = false;
  @Prop message: string = '';
  @BuilderParam items: () => void;
  onMode: (value: number) => void = (_value: number): void => {};
  onEdit: () => void = (): void => {};
  onCompose: () => void = (): void => {};
  onSettings: () => void = (): void => {};
  onWeb: () => void = (): void => {};
  onOpenAppearance: () => void = (): void => {};
  onSignOut: () => void = (): void => {};
  onBrowse?: () => void;
  onRetryRead?: () => void;
  onOpenOfficialPost: (post: PublicPost) => void = (_post: PublicPost): void => {};
  onOpenAuthor: (username: string) => void = (_username: string): void => {};
  @StorageProp('timelineFontScale') private fontScale: number = 1;
  @StorageProp('threadsSessionUserId') @Watch('sessionChanged') private sessionUserId: string = '';
  @StorageProp('threadsSessionBio') private sessionBio: string = '';
  @State private officialPosts: PublicPost[] = [];
  @State private officialCursor: string = '';
  @State private officialLoading: boolean = false;
  @State private officialLoadingMore: boolean = false;
  @State private officialNotice: string = '';
  @State private liveRepliesSelected: boolean = false;
  @State private officialReplies: PublicPost[] = [];
  @State private officialRepliesCursor: string = '';
  @State private officialRepliesLoading: boolean = false;
  @State private officialRepliesLoadingMore: boolean = false;
  @State private officialRepliesNotice: string = '';
  @State private pendingDeleteId: string = '';
  @State private deletingPostId: string = '';
  @State private followSheetOpen: boolean = false;
  @State private followSheetTab: 'followers' | 'following' = 'followers';
  @State private followUsers: NativeRecommendedUser[] = [];
  @State private followCursor: string = '';
  @State private followHasMore: boolean = false;
  @State private followLoading: boolean = false;
  @State private followError: string = '';
  @State private followLoginRequired: boolean = false;
  private officialRequestVersion: number = 0;
  private officialRepliesRequestVersion: number = 0;
  private officialDeleteRequestVersion: number = 0;
  private followRequestVersion: number = 0;
  private mounted: boolean = false;

  aboutToAppear(): void {
    this.mounted = true;
    this.sessionChanged();
  }

  aboutToDisappear(): void {
    this.mounted = false;
    this.officialRequestVersion += 1;
    this.officialRepliesRequestVersion += 1;
    this.officialDeleteRequestVersion += 1;
    this.resetFollowSheet();
  }

  private sessionChanged(): void {
    this.resetFollowSheet();
    this.officialDeleteRequestVersion += 1;
    this.pendingDeleteId = '';
    this.deletingPostId = '';
    if (!this.mounted) { return; }
    this.officialRequestVersion += 1;
    this.officialPosts = [];
    this.officialCursor = '';
    this.officialLoading = false;
    this.officialLoadingMore = false;
    this.officialNotice = '';
    this.liveRepliesSelected = false;
    this.officialRepliesRequestVersion += 1;
    this.officialReplies = [];
    this.officialRepliesCursor = '';
    this.officialRepliesLoading = false;
    this.officialRepliesLoadingMore = false;
    this.officialRepliesNotice = '';
    if (this.sessionLoggedIn && this.sessionUserId.trim().length > 0) {
      this.loadOfficialPosts(false);
    }
  }

  private resetFollowSheet(): void {
    this.followRequestVersion += 1;
    this.followSheetOpen = false;
    this.followSheetTab = 'followers';
    this.followUsers = [];
    this.followCursor = '';
    this.followHasMore = false;
    this.followLoading = false;
    this.followError = '';
    this.followLoginRequired = false;
  }

  private openFollowSheet(tab: 'followers' | 'following'): void {
    if (!this.mounted) { return; }
    this.followSheetTab = tab;
    this.followSheetOpen = true;
    this.loadFollowList(false);
  }

  private async loadFollowList(append: boolean): Promise<void> {
    if (!this.mounted || !this.followSheetOpen) { return; }
    if (append && (this.followLoading || !this.followHasMore || !this.followCursor || this.followLoginRequired)) { return; }
    const userId: string = this.sessionUserId.trim();
    const tab: 'followers' | 'following' = this.followSheetTab;
    const cursor: string = append ? this.followCursor : '';
    const current: number = ++this.followRequestVersion;
    if (!append) {
      this.followUsers = [];
      this.followCursor = '';
      this.followHasMore = false;
    }
    this.followError = '';
    this.followLoginRequired = !this.sessionLoggedIn;
    this.followLoading = !this.followLoginRequired && userId.length > 0;
    if (this.followLoginRequired) { return; }
    if (!userId) {
      this.followError = '暂未获取账号资料，请稍后重试。';
      return;
    }
    try {
      const page: NativeFollowListPage = tab === 'followers' ?
        await fetchNativeFollowers(userId, cursor) : await fetchNativeFollowing(userId, cursor);
      if (!this.mounted || !this.followSheetOpen || current !== this.followRequestVersion ||
        tab !== this.followSheetTab || !this.sessionLoggedIn || userId !== this.sessionUserId.trim()) { return; }
      this.followLoginRequired = page.loginRequired;
      this.followError = page.error;
      if (page.loginRequired) {
        this.followUsers = [];
        this.followCursor = '';
        this.followHasMore = false;
        return;
      }
      if (page.error) { return; }
      const combined: NativeRecommendedUser[] = append ? this.followUsers.slice() : [];
      const seen: Set<string> = new Set<string>(combined.map<string>((user: NativeRecommendedUser): string => user.userId || user.username));
      for (const user of page.users) {
        const key: string = user.userId || user.username;
        if (!seen.has(key)) { seen.add(key); combined.push(user); }
      }
      this.followUsers = combined;
      this.followCursor = page.hasMore && page.nextCursor !== cursor ? page.nextCursor : '';
      this.followHasMore = this.followCursor.length > 0;
    } catch (_error) {
      if (this.mounted && this.followSheetOpen && current === this.followRequestVersion &&
        tab === this.followSheetTab && this.sessionLoggedIn && userId === this.sessionUserId.trim()) {
        this.followError = '暂时无法读取列表，请稍后重试。';
      }
    } finally {
      if (this.mounted && current === this.followRequestVersion) { this.followLoading = false; }
    }
  }

  private async loadOfficialPosts(append: boolean): Promise<void> {
    const userId: string = this.sessionUserId.trim();
    if (!this.mounted || !this.sessionLoggedIn || !userId || this.officialLoading || this.officialLoadingMore) { return; }
    if (append && !this.officialCursor) { return; }
    const current: number = ++this.officialRequestVersion;
    const cursor: string = append ? this.officialCursor : '';
    this.officialLoading = !append;
    this.officialLoadingMore = append;
    this.officialNotice = '';
    try {
      const page: OfficialAccountProfilePage = await fetchNativeAuthorPosts(userId, cursor);
      if (!this.mounted || current !== this.officialRequestVersion || !this.sessionLoggedIn ||
        userId !== this.sessionUserId.trim()) { return; }
      if (page.error || page.pagination === 'login_required') {
        this.officialNotice = page.error || 'Threads 会话已过期，请重新连接账号后刷新。';
        return;
      }
      const combined: PublicPost[] = append ? this.officialPosts.slice() : [];
      const seen: Set<string> = new Set<string>(combined.map((post: PublicPost): string => post.permalink || post.id));
      for (const post of page.posts) {
        const key: string = post.permalink || post.id;
        if (!seen.has(key)) { seen.add(key); combined.push(post); }
      }
      this.officialPosts = combined;
      this.officialCursor = page.nextCursor !== cursor ? page.nextCursor : '';
    } catch (_error) {
      if (this.mounted && current === this.officialRequestVersion && this.sessionLoggedIn &&
        userId === this.sessionUserId.trim()) {
        this.officialNotice = '暂时无法读取 Threads 串文，请稍后刷新。本机内容仍可使用。';
      }
    } finally {
      if (this.mounted && current === this.officialRequestVersion) {
        this.officialLoading = false;
        this.officialLoadingMore = false;
      }
    }
  }

  private selectLiveTab(showReplies: boolean): void {
    if (this.liveRepliesSelected === showReplies) { return; }
    this.liveRepliesSelected = showReplies;
    this.officialRepliesRequestVersion += 1;
    this.officialRepliesLoading = false;
    this.officialRepliesLoadingMore = false;
    if (showReplies) { this.loadOfficialReplies(false); }
  }

  private async loadOfficialReplies(append: boolean): Promise<void> {
    const userId: string = this.sessionUserId.trim();
    if (!this.mounted || !this.sessionLoggedIn || !this.liveRepliesSelected || !userId ||
      this.officialRepliesLoading || this.officialRepliesLoadingMore) { return; }
    if (append && !this.officialRepliesCursor) { return; }
    const current: number = ++this.officialRepliesRequestVersion;
    const cursor: string = append ? this.officialRepliesCursor : '';
    this.officialRepliesLoading = !append;
    this.officialRepliesLoadingMore = append;
    this.officialRepliesNotice = '';
    try {
      const page: OfficialAccountProfilePage = await fetchNativeProfileReplies(userId, cursor);
      if (!this.mounted || current !== this.officialRepliesRequestVersion || !this.sessionLoggedIn ||
        userId !== this.sessionUserId.trim()) { return; }
      if (page.error || page.pagination === 'login_required') {
        this.officialRepliesNotice = page.error || 'Threads 会话已过期，请重新连接账号后刷新回复。';
        return;
      }
      const combined: PublicPost[] = append ? this.officialReplies.slice() : [];
      const seen: Set<string> = new Set<string>(combined.map((post: PublicPost): string => post.permalink || post.id));
      for (const post of page.posts) {
        const key: string = post.permalink || post.id;
        if (!seen.has(key)) { seen.add(key); combined.push(post); }
      }
      this.officialReplies = combined;
      this.officialRepliesCursor = page.pagination === 'has_more' && page.nextCursor !== cursor ? page.nextCursor : '';
    } catch (_error) {
      if (this.mounted && current === this.officialRepliesRequestVersion && this.sessionLoggedIn &&
        userId === this.sessionUserId.trim()) {
        this.officialRepliesNotice = '暂时无法读取 Threads 回复，请稍后刷新。';
      }
    } finally {
      if (this.mounted && current === this.officialRepliesRequestVersion) {
        this.officialRepliesLoading = false;
        this.officialRepliesLoadingMore = false;
      }
    }
  }

  private liveDeleteAnimation(): AnimateParam {
    const animation: AnimateParam = {
      duration: motionPresetOf(this.motionStyle).durationMs,
      curve: Curve.Friction
    };
    return animation;
  }

  private isCurrentLiveDelete(current: number, userId: string): boolean {
    return this.mounted && this.sessionLoggedIn && current === this.officialDeleteRequestVersion &&
      userId === this.sessionUserId.trim();
  }

  private async deleteLivePost(post: PublicPost): Promise<void> {
    const userId: string = this.sessionUserId.trim();
    if (!this.mounted || !this.sessionLoggedIn || !userId || !post.id ||
      this.pendingDeleteId !== post.id || this.deletingPostId.length > 0) { return; }
    const current: number = ++this.officialDeleteRequestVersion;
    this.deletingPostId = post.id;
    this.officialNotice = '';
    this.officialRepliesNotice = '';
    try {
      const res: NativeWriteResult = await mutateNativeDeletePost(post.id);
      if (!this.isCurrentLiveDelete(current, userId)) { return; }
      if (!res.ok) {
        this.officialNotice = res.error;
        this.officialRepliesNotice = res.error;
        return;
      }
      // Discard reads started before deletion so their results cannot restore the removed post.
      this.officialRequestVersion += 1;
      this.officialRepliesRequestVersion += 1;
      this.officialLoading = false;
      this.officialLoadingMore = false;
      this.officialRepliesLoading = false;
      this.officialRepliesLoadingMore = false;
      this.getUIContext().animateTo(this.liveDeleteAnimation(), (): void => {
        this.officialPosts = this.officialPosts.filter((item: PublicPost): boolean => item.id !== post.id);
        this.officialReplies = this.officialReplies.filter((item: PublicPost): boolean => item.id !== post.id);
        this.pendingDeleteId = '';
      });
      this.officialNotice = '已从 Threads 删除该串文。';
      this.officialRepliesNotice = '已从 Threads 删除该串文。';
    } catch (_error) {
      if (this.isCurrentLiveDelete(current, userId)) {
        this.officialNotice = '暂时无法删除该串文，请稍后重试。';
        this.officialRepliesNotice = this.officialNotice;
      }
    } finally {
      if (this.isCurrentLiveDelete(current, userId)) { this.deletingPostId = ''; }
    }
  }

  private focusCurrentMode(): void {
    try {
      this.getUIContext().getFocusController().requestFocus(`library-mode-${this.mode}`);
    } catch (_error) {
      // The profile tab may no longer be visible.
    }
  }

  private emptyTitle(): string {
    switch (this.mode) {
      case 1: return '还没有收藏';
      case 2: return '还没有点赞';
      case 3: return '还没有回复';
      default: return this.mediaMode === 1 ? '还没有图片帖' : this.mediaMode === 2 ? '还没有视频帖' : '还没有本机帖子';
    }
  }

  private emptyDetail(): string {
    switch (this.mode) {
      case 1: return '点按帖子下方的收藏按钮，就能在这里找到它。';
      case 2: return '点按帖子下方的点赞按钮，就能在这里找到它。';
      case 3: return '打开帖子并写下回复，你的本机回复就会出现在这里。';
      default: return this.mediaMode === 0 ? '写一条草稿，预览后可将它加入本机时间线。' :
        '切回「全部」可以查看其他本机帖子。';
    }
  }

  private managementDetail(): string {
    switch (this.mode) {
      case 1: return '再次点按帖子的收藏按钮可取消收藏。';
      case 2: return '再次点按帖子的点赞按钮可取消点赞。';
      case 3: return '点按回复查看原帖，或用「删除回复」移除本机回复。';
      default: return '可从「帖子操作」编辑；打开详情可删除本机帖子。';
    }
  }

  @Builder
  FollowListSheetBuilder() {
    FollowListSheet({ activeTab: this.followSheetTab, users: this.followUsers, loading: this.followLoading,
      hasMore: this.followHasMore, error: this.followError, loginRequired: this.followLoginRequired,
      themeAccent: this.themeAccent, motionStyle: this.motionStyle,
      onSelectTab: (tab: 'followers' | 'following'): void => { this.openFollowSheet(tab); },
      onLoadMore: (): void => { this.loadFollowList(true); },
      onRefresh: (): void => { this.loadFollowList(false); },
      onOpenAuthor: (username: string, _userId: string): void => {
        this.resetFollowSheet();
        this.onOpenAuthor(username);
      },
      onOpenLogin: (): void => {
        this.resetFollowSheet();
        this.onWeb();
      },
      onClose: (): void => { this.resetFollowSheet(); } })
  }

  @Builder
  Profile() {
    Column({ space: 10 }) {
      Column({ space: 10 }) {
        Row({ space: 8 }) {
          Text('我的').layoutWeight(1).fontSize('15fp').fontWeight(FontWeight.Medium)
            .fontColor($r('app.color.timeline_text_secondary'))
          Button('外观', { type: ButtonType.Normal }).id('library-appearance').buttonStyle(ButtonStyleMode.TEXTUAL)
            .constraintSize({ minWidth: 48, minHeight: 48 }).padding({ left: 8, right: 8 })
            .hoverEffect(HoverEffect.Highlight)
            .fontSize('14fp').fontColor(accentColorResource(this.themeAccent)).onClick(() => this.onOpenAppearance())
          Button('设置', { type: ButtonType.Normal }).id('library-settings').buttonStyle(ButtonStyleMode.TEXTUAL)
            .constraintSize({ minWidth: 48, minHeight: 48 }).padding({ left: 8, right: 8 })
            .hoverEffect(HoverEffect.Highlight)
            .fontSize('14fp').fontColor($r('app.color.timeline_text_body')).onClick(() => this.onSettings())
        }.width('100%').alignItems(VerticalAlign.Center)
        Row({ space: 12 }) {
          Text(this.identity.name).id('library-identity-name').layoutWeight(1).fontSize('30fp')
            .fontWeight(FontWeight.Bold).fontColor($r('app.color.timeline_text_primary')).wordBreak(WordBreak.BREAK_WORD)
          if (this.fontScale < 1.4) {
            Stack() {
              SymbolGlyph($r('sys.symbol.person_fill')).fontSize('28vp')
                .fontColor([onAccentColorResource(this.themeAccent)]).accessibilityLevel('no')
            }.width(52).height(52).borderRadius(26).backgroundColor(accentColorResource(this.themeAccent))
              .animation({ duration: motionPresetOf(this.motionStyle).durationMs, curve: Curve.EaseOut })
              .accessibilityLevel('no')
          }
        }.width('100%').alignItems(VerticalAlign.Top)
        Text(this.sessionLoggedIn ? (this.sessionBio || '暂未添加 Threads 个人简介') : (this.identity.bio.length > 0 ? this.identity.bio : '添加个人简介，展示你的 Threads 风格'))
          .id('library-identity-bio').width('100%').fontSize('16fp').wordBreak(WordBreak.BREAK_WORD)
          .fontColor((this.sessionLoggedIn ? this.sessionBio.length > 0 : this.identity.bio.length > 0) ?
            $r('app.color.timeline_text_body') : $r('app.color.timeline_text_secondary'))
        Row({ space: 16 }) {
          Text(`${this.postCount} 帖子`).fontSize('14fp').fontWeight(FontWeight.Medium)
            .fontColor($r('app.color.timeline_text_primary'))
          Text(`${this.savedCount} 收藏`).fontSize('14fp').fontColor($r('app.color.timeline_text_secondary'))
          Text(`${this.likedCount} 点赞`).fontSize('14fp').fontColor($r('app.color.timeline_text_secondary'))
        }.width('100%').padding({ top: 2 })
        if (this.sessionLoggedIn) {
          Flex({ wrap: FlexWrap.Wrap, space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(4) } }) {
            Button(`${this.sessionFollowers} 粉丝`, { type: ButtonType.Normal }).id('library-open-followers')
              .buttonStyle(ButtonStyleMode.TEXTUAL).constraintSize({ minWidth: 48, minHeight: 48 }).padding(8)
              .hoverEffect(HoverEffect.Highlight)
              .fontSize('14fp').fontColor($r('app.color.timeline_text_secondary'))
              .accessibilityText('查看我的粉丝').onClick((): void => { this.openFollowSheet('followers'); })
            Button('关注中', { type: ButtonType.Normal }).id('library-open-following')
              .buttonStyle(ButtonStyleMode.TEXTUAL).constraintSize({ minWidth: 48, minHeight: 48 }).padding(8)
              .hoverEffect(HoverEffect.Highlight)
              .fontSize('14fp').fontColor($r('app.color.timeline_text_secondary'))
              .accessibilityText('查看我关注的人').onClick((): void => { this.openFollowSheet('following'); })
          }.width('100%')
          Row({ space: 8 }) {
            Text(this.sessionUsername ? `已连接 @${this.sessionUsername}` : '已连接 Threads 账号')
              .id('library-session-badge').layoutWeight(1).fontSize('13fp').fontWeight(FontWeight.Medium)
              .fontColor(accentColorResource(this.themeAccent))
            Button('退出登录').id('library-sign-out').buttonStyle(ButtonStyleMode.TEXTUAL)
              .constraintSize({ minHeight: 44 }).fontSize('13fp')
              .hoverEffect(HoverEffect.Highlight)
              .fontColor($r('app.color.timeline_text_secondary')).onClick(() => this.onSignOut())
          }.width('100%').padding({ left: 12, right: 8, top: 4, bottom: 4 }).borderRadius(12)
            .backgroundColor($r('app.color.timeline_surface_muted'))
        }
      }.width('100%').alignItems(HorizontalAlign.Start).padding(16).borderRadius(18)
        .backgroundColor($r('app.color.timeline_surface'))
      Flex({ wrap: FlexWrap.Wrap, space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(8) } }) {
        Button('编辑资料', { type: ButtonType.Normal })
          .id('library-edit').width(this.fontScale >= 1.4 ? '100%' : '45%').flexGrow(1).constraintSize({ minHeight: 48 })
          .padding({ left: 14, right: 14, top: 8, bottom: 8 }).borderRadius(12)
          .fontSize('15fp').fontWeight(FontWeight.Medium).fontColor($r('app.color.timeline_text_primary'))
          .backgroundColor(Color.Transparent).border({ width: 1, color: $r('app.color.timeline_border') })
          .hoverEffect(HoverEffect.Highlight)
          .enabled(!this.busy).onClick(() => this.onEdit())
        Button('发新串文', { type: ButtonType.Normal })
          .id('library-compose').width(this.fontScale >= 1.4 ? '100%' : '45%').flexGrow(1).constraintSize({ minHeight: 48 })
          .padding({ left: 14, right: 14, top: 8, bottom: 8 }).borderRadius(12)
          .fontSize('15fp').fontWeight(FontWeight.Medium).fontColor(onAccentColorResource(this.themeAccent))
          .backgroundColor(accentColorResource(this.themeAccent))
          .animation({ duration: motionPresetOf(this.motionStyle).durationMs, curve: Curve.EaseOut })
          .hoverEffect(HoverEffect.Highlight)
          .enabled(!this.busy).onClick(() => this.onCompose())
      }.width('100%').margin({ top: 4 })
      Button({ type: ButtonType.Normal }) {
        Text('连接 / 打开 Threads 官方网页').fontSize('14fp').wordBreak(WordBreak.BREAK_WORD)
          .fontColor(accentColorResource(this.themeAccent)).accessibilityLevel('no')
      }.id('library-web').buttonStyle(ButtonStyleMode.TEXTUAL).constraintSize({ minWidth: 48, minHeight: 48, maxWidth: '100%' })
        .hoverEffect(HoverEffect.Highlight)
        .padding(8).accessibilityText('打开 Threads 网页').onClick(() => this.onWeb())
    }.width('100%').alignItems(HorizontalAlign.Start)
  }

  @Builder
  ModeButton(value: number, label: string) {
    Button({ type: ButtonType.Normal }) {
      Column() {
        Text(label).width('100%').textAlign(TextAlign.Center).constraintSize({ minHeight: 46 })
          .padding({ top: 8, bottom: 8 }).fontSize('15fp')
          .fontWeight(this.mode === value ? FontWeight.Bold : FontWeight.Medium)
          .fontColor(this.mode === value ? $r('app.color.timeline_text_primary') : $r('app.color.timeline_text_secondary'))
          .accessibilityLevel('no')
        Divider().strokeWidth(2)
          .color(this.mode === value ? accentColorResource(this.themeAccent) : $r('app.color.timeline_border'))
      }.width('100%')
    }.id(`library-mode-${value}`).width(this.fontScale >= 1.4 ? '50%' : '25%')
      .constraintSize({ minWidth: 48, minHeight: 48 }).padding(0).borderRadius(8)
      .backgroundColor(this.mode === value ? $r('app.color.timeline_surface_muted') : Color.Transparent)
      .focusBox({ margin: LengthMetrics.vp(-2), strokeColor: ColorMetrics.resourceColor($r('app.color.timeline_text_primary')),
        strokeWidth: LengthMetrics.vp(2) })
      .hoverEffect(HoverEffect.Highlight)
      .accessibilityText(label).accessibilitySelected(this.mode === value)
      .onClick(() => { if (this.mode !== value) { this.onMode(value); } })
  }

  @Builder
  LiveContentTabs() {
    if (this.sessionLoggedIn && this.sessionUserId.trim().length > 0) {
      Row({ space: 8 }) {
        Button('我的串文', { type: ButtonType.Capsule }).id('library-live-tab-threads')
          .layoutWeight(1).constraintSize({ minHeight: 48 }).padding({ left: 12, right: 12, top: 8, bottom: 8 })
          .fontSize('14fp').fontWeight(this.liveRepliesSelected ? FontWeight.Medium : FontWeight.Bold)
          .labelStyle({ maxLines: 2 }).buttonStyle(ButtonStyleMode.TEXTUAL)
          .backgroundColor(this.liveRepliesSelected ? $r('app.color.timeline_surface_muted') : accentColorResource(this.themeAccent))
          .fontColor(this.liveRepliesSelected ? $r('app.color.timeline_text_primary') : onAccentColorResource(this.themeAccent))
          .hoverEffect(HoverEffect.Highlight)
          .accessibilitySelected(!this.liveRepliesSelected).onClick((): void => { this.selectLiveTab(false); })
        Button('我的回复', { type: ButtonType.Capsule }).id('library-live-tab-replies')
          .layoutWeight(1).constraintSize({ minHeight: 48 }).padding({ left: 12, right: 12, top: 8, bottom: 8 })
          .fontSize('14fp').fontWeight(this.liveRepliesSelected ? FontWeight.Bold : FontWeight.Medium)
          .labelStyle({ maxLines: 2 }).buttonStyle(ButtonStyleMode.TEXTUAL)
          .backgroundColor(this.liveRepliesSelected ? accentColorResource(this.themeAccent) : $r('app.color.timeline_surface_muted'))
          .fontColor(this.liveRepliesSelected ? onAccentColorResource(this.themeAccent) : $r('app.color.timeline_text_primary'))
          .hoverEffect(HoverEffect.Highlight)
          .accessibilitySelected(this.liveRepliesSelected).onClick((): void => { this.selectLiveTab(true); })
      }.width('100%').alignItems(VerticalAlign.Top)
    }
  }

  @Builder
  LiveDeleteActions(post: PublicPost) {
    Flex({ wrap: FlexWrap.Wrap, justifyContent: FlexAlign.End,
      space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(4) } }) {
      if (this.pendingDeleteId === post.id) {
        Button(this.deletingPostId === post.id ? '删除中…' : '确认删除', { type: ButtonType.Normal })
          .id('library-live-delete-confirm-' + post.id).buttonStyle(ButtonStyleMode.TEXTUAL)
          .constraintSize({ minWidth: 48, minHeight: 44 }).padding({ left: 8, right: 8 })
          .fontSize('13fp').fontColor(accentColorResource(this.themeAccent))
          .hoverEffect(HoverEffect.Highlight).enabled(this.deletingPostId.length === 0)
          .onClick((): void => { this.deleteLivePost(post); })
        Button('取消', { type: ButtonType.Normal }).id('library-live-delete-cancel-' + post.id)
          .buttonStyle(ButtonStyleMode.TEXTUAL).constraintSize({ minWidth: 48, minHeight: 44 })
          .padding({ left: 8, right: 8 }).fontSize('13fp').fontColor($r('app.color.timeline_text_secondary'))
          .hoverEffect(HoverEffect.Highlight).enabled(this.deletingPostId.length === 0)
          .onClick((): void => { this.pendingDeleteId = ''; })
      } else {
        Button('删除', { type: ButtonType.Normal }).id('library-live-delete-' + post.id)
          .buttonStyle(ButtonStyleMode.TEXTUAL).constraintSize({ minWidth: 48, minHeight: 44 })
          .padding({ left: 8, right: 8 }).fontSize('13fp').fontColor($r('app.color.timeline_text_secondary'))
          .hoverEffect(HoverEffect.Highlight).enabled(this.deletingPostId.length === 0)
          .onClick((): void => { this.pendingDeleteId = post.id; })
      }
    }.width('100%').padding({ left: 14, right: 14, bottom: 8 })
  }

  @Builder
  OfficialReplies() {
    if (this.sessionLoggedIn && this.sessionUserId.trim().length > 0) {
      Column({ space: 10 }) {
        Row({ space: 8 }) {
          Text('我的 Threads 实时回复').layoutWeight(1).fontSize('20fp').fontWeight(FontWeight.Bold)
            .wordBreak(WordBreak.BREAK_WORD).fontColor($r('app.color.timeline_text_primary'))
          Button(this.officialRepliesLoading ? '刷新中…' : '刷新', { type: ButtonType.Capsule })
            .id('library-official-replies-refresh').buttonStyle(ButtonStyleMode.TEXTUAL)
            .constraintSize({ minWidth: 48, minHeight: 48 }).fontSize('14fp')
            .fontColor(accentColorResource(this.themeAccent)).accessibilityText('刷新我的 Threads 回复')
            .hoverEffect(HoverEffect.Highlight)
            .enabled(!this.officialRepliesLoading && !this.officialRepliesLoadingMore)
            .onClick((): void => { this.loadOfficialReplies(false); })
        }.width('100%').alignItems(VerticalAlign.Top)
        if (this.officialRepliesLoading || this.officialRepliesNotice.length > 0 || this.officialReplies.length === 0) {
          Text(this.officialRepliesLoading ? '正在读取 Threads 回复…' : this.officialRepliesNotice || '暂时没有可显示的 Threads 回复。')
            .id('library-official-replies-status').width('100%').fontSize('14fp').wordBreak(WordBreak.BREAK_WORD)
            .fontColor($r('app.color.timeline_text_secondary')).accessibilityLevel('yes')
        }
        ForEach(this.officialReplies, (post: PublicPost): void => {
          Column() {
            Button({ type: ButtonType.Normal }) {
              Column({ space: 10 }) {
                Flex({ wrap: FlexWrap.Wrap, space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(4) } }) {
                  Text('@' + post.username).fontSize('14fp').fontWeight(FontWeight.Medium)
                    .wordBreak(WordBreak.BREAK_WORD).fontColor($r('app.color.timeline_text_primary'))
                  Text(formatThreadsRelativeTime(post.timestamp)).fontSize('13fp')
                    .fontColor($r('app.color.timeline_text_secondary'))
                }.width('100%')
                Text(post.text || (post.mediaType === 'TEXT_POST' ? '查看这条回复' : '查看媒体回复'))
                  .id('library-official-reply-body-' + post.id).width('100%').fontSize('16fp')
                  .wordBreak(WordBreak.BREAK_WORD).fontColor($r('app.color.timeline_text_body'))
                Flex({ wrap: FlexWrap.Wrap, space: { main: LengthMetrics.vp(16), cross: LengthMetrics.vp(4) } }) {
                  Text(`${post.likeCount ?? 0} 点赞`).fontSize('13fp').fontColor($r('app.color.timeline_text_secondary'))
                  Text(`${post.replyCount ?? 0} 回复`).fontSize('13fp').fontColor($r('app.color.timeline_text_secondary'))
                }.width('100%')
              }.width('100%').alignItems(HorizontalAlign.Start).padding(14)
            }.id('library-official-reply-' + post.id).width('100%').padding(0).borderRadius(14)
              .buttonStyle(ButtonStyleMode.TEXTUAL).backgroundColor($r('app.color.timeline_surface'))
              .hoverEffect(HoverEffect.Highlight).accessibilityText('查看 @' + post.username + ' 的 Threads 回复')
              .onClick((): void => { this.onOpenOfficialPost(post); })
            this.LiveDeleteActions(post)
          }.width('100%').alignItems(HorizontalAlign.Start).borderRadius(14)
            .backgroundColor($r('app.color.timeline_surface'))
            .transition(TransitionEffect.opacity(0).animation(this.liveDeleteAnimation()))
        }, (post: PublicPost): string => post.id + ':' + post.permalink)
        if (this.officialRepliesCursor) {
          Button(this.officialRepliesLoadingMore ? '加载中…' : '加载更多回复').id('library-official-replies-more')
            .buttonStyle(ButtonStyleMode.TEXTUAL).constraintSize({ minHeight: 48 }).fontSize('14fp')
            .hoverEffect(HoverEffect.Highlight)
            .fontColor(accentColorResource(this.themeAccent))
            .enabled(!this.officialRepliesLoading && !this.officialRepliesLoadingMore)
            .onClick((): void => { this.loadOfficialReplies(true); })
        }
      }.id('library-official-replies').width('100%').alignItems(HorizontalAlign.Start)
    }
  }

  @Builder
  OfficialThreads() {
    if (this.sessionLoggedIn && this.sessionUserId.trim().length > 0) {
      Column({ space: 10 }) {
        Row({ space: 8 }) {
          Text('我的 Threads 实时串文').layoutWeight(1).fontSize('20fp').fontWeight(FontWeight.Bold)
            .wordBreak(WordBreak.BREAK_WORD).fontColor($r('app.color.timeline_text_primary'))
          Button(this.officialLoading ? '刷新中…' : '刷新', { type: ButtonType.Capsule })
            .id('library-official-refresh').buttonStyle(ButtonStyleMode.TEXTUAL)
            .constraintSize({ minWidth: 48, minHeight: 48 }).fontSize('14fp')
            .fontColor(accentColorResource(this.themeAccent)).accessibilityText('刷新我的 Threads 串文')
            .hoverEffect(HoverEffect.Highlight)
            .enabled(!this.officialLoading && !this.officialLoadingMore)
            .onClick((): void => { this.loadOfficialPosts(false); })
        }.width('100%').alignItems(VerticalAlign.Top)
        if (this.officialLoading || this.officialNotice.length > 0 || this.officialPosts.length === 0) {
          Text(this.officialLoading ? '正在读取 Threads 串文…' : this.officialNotice || '暂时没有可显示的 Threads 串文。')
            .id('library-official-status').width('100%').fontSize('14fp').wordBreak(WordBreak.BREAK_WORD)
            .fontColor($r('app.color.timeline_text_secondary')).accessibilityLevel('yes')
        }
        ForEach(this.officialPosts, (post: PublicPost): void => {
          Column() {
            Button({ type: ButtonType.Normal }) {
              Column({ space: 10 }) {
                if (post.repostedBy) {
                  Text('@' + post.repostedBy + ' 转发了').width('100%').fontSize('13fp')
                    .wordBreak(WordBreak.BREAK_WORD).fontColor($r('app.color.timeline_text_secondary'))
                }
                Flex({ wrap: FlexWrap.Wrap, space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(4) } }) {
                  Text('@' + post.username).fontSize('14fp').fontWeight(FontWeight.Medium)
                    .wordBreak(WordBreak.BREAK_WORD).fontColor($r('app.color.timeline_text_primary'))
                  Text(formatThreadsRelativeTime(post.timestamp)).fontSize('13fp')
                    .fontColor($r('app.color.timeline_text_secondary'))
                }.width('100%')
                Text(post.text || (post.mediaType === 'TEXT_POST' ? '查看这条串文' : '查看媒体串文'))
                  .id('library-official-body-' + post.id).width('100%').fontSize('16fp')
                  .wordBreak(WordBreak.BREAK_WORD).fontColor($r('app.color.timeline_text_body'))
                Flex({ wrap: FlexWrap.Wrap, space: { main: LengthMetrics.vp(16), cross: LengthMetrics.vp(4) } }) {
                  Text(`${post.likeCount ?? 0} 点赞`).fontSize('13fp').fontColor($r('app.color.timeline_text_secondary'))
                  Text(`${post.replyCount ?? 0} 回复`).fontSize('13fp').fontColor($r('app.color.timeline_text_secondary'))
                }.width('100%')
              }.width('100%').alignItems(HorizontalAlign.Start).padding(14)
            }.id('library-official-post-' + post.id).width('100%').padding(0).borderRadius(14)
              .buttonStyle(ButtonStyleMode.TEXTUAL).backgroundColor($r('app.color.timeline_surface'))
              .hoverEffect(HoverEffect.Highlight).accessibilityText('查看 @' + post.username + ' 的 Threads 串文')
              .onClick((): void => { this.onOpenOfficialPost(post); })
            this.LiveDeleteActions(post)
          }.width('100%').alignItems(HorizontalAlign.Start).borderRadius(14)
            .backgroundColor($r('app.color.timeline_surface'))
            .transition(TransitionEffect.opacity(0).animation(this.liveDeleteAnimation()))
        }, (post: PublicPost): string => post.id + ':' + post.permalink)
        if (this.officialCursor) {
          Button(this.officialLoadingMore ? '加载中…' : '加载更多串文').id('library-official-more')
            .buttonStyle(ButtonStyleMode.TEXTUAL).constraintSize({ minHeight: 48 }).fontSize('14fp')
            .hoverEffect(HoverEffect.Highlight)
            .fontColor(accentColorResource(this.themeAccent)).enabled(!this.officialLoading && !this.officialLoadingMore)
            .onClick((): void => { this.loadOfficialPosts(true); })
        }
      }.id('library-official-threads').width('100%').alignItems(HorizontalAlign.Start)
    }
  }

  @Builder
  Status() {
    if (this.busy || this.message.length > 0 || this.canRetryRead) {
      Column({ space: 6 }) {
        Text(this.busy ? '正在处理本机内容…' : this.canRetryRead ? '暂时无法读取本机内容' : this.message)
          .id('library-status').width('100%').fontSize('15fp').fontWeight(FontWeight.Medium)
          .wordBreak(WordBreak.BREAK_WORD).fontColor($r('app.color.timeline_text_primary')).accessibilityLevel('yes')
        if (!this.busy && this.canRetryRead) {
          if (this.message.length > 0) {
            Text(this.message).width('100%').fontSize('14fp').wordBreak(WordBreak.BREAK_WORD)
              .fontColor($r('app.color.timeline_text_secondary'))
          }
          Button('重试读取').id('library-retry-read').buttonStyle(ButtonStyleMode.TEXTUAL)
            .constraintSize({ minHeight: 48 }).fontSize('15fp').fontColor($r('app.color.timeline_text_primary'))
            .hoverEffect(HoverEffect.Highlight)
            .onClick(() => { this.focusCurrentMode(); this.onRetryRead?.(); })
        }
      }.width('100%').alignItems(HorizontalAlign.Start).padding(14).borderRadius(14)
        .backgroundColor($r('app.color.timeline_surface_muted'))
    }
  }

  @Builder
  EmptyLibrary() {
    Column({ space: 8 }) {
      Text(this.emptyTitle()).width('100%').fontSize('18fp').fontWeight(FontWeight.Bold)
        .fontColor($r('app.color.timeline_text_primary'))
      Text(this.emptyDetail()).width('100%').fontSize('14fp').fontColor($r('app.color.timeline_text_secondary'))
      if (this.mode === 0 && this.mediaMode !== 0) {
        Button('查看全部帖子').id('library-empty-all-posts').buttonStyle(ButtonStyleMode.TEXTUAL)
          .constraintSize({ minHeight: 48 }).fontSize('15fp').fontColor($r('app.color.timeline_text_primary'))
          .hoverEffect(HoverEffect.Highlight)
          .onClick(() => { this.focusCurrentMode(); this.onMediaMode(0); })
      } else if (this.mode === 0) {
        Button('写帖草稿').id('library-empty-compose').buttonStyle(ButtonStyleMode.TEXTUAL)
          .constraintSize({ minHeight: 48 }).fontSize('15fp').fontColor($r('app.color.timeline_text_primary'))
          .hoverEffect(HoverEffect.Highlight)
          .onClick(() => this.onCompose())
      } else if (this.onBrowse !== undefined) {
        Button('去首页看看').id('library-empty-browse').buttonStyle(ButtonStyleMode.TEXTUAL)
          .constraintSize({ minHeight: 48 }).fontSize('15fp').fontColor($r('app.color.timeline_text_primary'))
          .hoverEffect(HoverEffect.Highlight)
          .onClick(() => { this.onBrowse?.(); })
      }
    }.id('library-empty').width('100%').alignItems(HorizontalAlign.Start).padding(14).borderRadius(14)
      .backgroundColor($r('app.color.timeline_surface'))
  }

  build() {
    Scroll() {
      Column({ space: 12 }) {
        this.Profile()
        Divider().strokeWidth(0.5).color($r('app.color.timeline_border'))
        Text('我的内容').width('100%').fontSize('20fp').fontWeight(FontWeight.Bold)
          .fontColor($r('app.color.timeline_text_primary'))
        Flex({ wrap: FlexWrap.Wrap }) {
          this.ModeButton(0, '帖子')
          this.ModeButton(1, '收藏')
          this.ModeButton(2, '点赞')
          this.ModeButton(3, '回复')
        }.width('100%')
        if (this.mode === 0) {
          this.LiveContentTabs()
          if (this.liveRepliesSelected) {
            this.OfficialReplies()
          } else {
            this.OfficialThreads()
          }
          TabSegmentButtonV2({ items: this.mediaFilters, itemMaxFontScale: 2, selectedIndex: this.mediaMode,
            itemMinHeight: LengthMetrics.vp(48), $selectedIndex: (value: number) => this.onMediaMode(value) })
            .id('library-media-filter').width('100%').constraintSize({ maxWidth: this.fontScale >= 1.4 ? PROFILE_MAX_WIDTH : 388 })
        }
        this.Status()
        if (this.hasItems) {
          Column({ space: 10 }) {
            Text(this.managementDetail()).width('100%').fontSize('14fp').fontColor($r('app.color.timeline_text_secondary'))
            this.items()
          }.width('100%').alignItems(HorizontalAlign.Start)
        } else if (!this.busy && !this.canRetryRead) {
          this.EmptyLibrary()
        }
      }.width('100%').constraintSize({ maxWidth: PROFILE_MAX_WIDTH }).alignItems(HorizontalAlign.Start)
        .padding({ left: 18, right: 18, top: 20, bottom: 24 })
    }.id('library-hub').width('100%').height('100%').align(Alignment.Top)
      .scrollBar(BarState.Auto).backgroundColor($r('app.color.timeline_background'))
      .bindSheet(this.followSheetOpen, this.FollowListSheetBuilder(), {
        height: SheetSize.LARGE, dragBar: true, backgroundColor: $r('app.color.timeline_surface'),
        onDisappear: (): void => { this.resetFollowSheet(); }
      })
  }
}

@Component
export struct IdentityEditor {
  @Prop name: string = '';
  @Prop bio: string = '';
  @Prop busy: boolean = false;
  @Prop message: string = '';
  onName: (value: string) => void = (_value: string): void => {};
  onBio: (value: string) => void = (_value: string): void => {};
  onSave: () => void = (): void => {};
  onBack: () => void = (): void => {};

  private fieldCount(value: string, limit: number): string {
    const count = identityLength(value);
    if (count < 0) { return `最多 ${limit} 个字符`; }
    return count > limit ? `${count} / ${limit} 个字符 · 超出 ${count - limit} 个` : `${count} / ${limit} 个字符`;
  }

  private nameError(): string {
    const name = this.name.trim();
    if (name.length === 0) { return '请输入名称。'; }
    if (identityLength(name) > IDENTITY_NAME_LIMIT) { return `名称最多 ${IDENTITY_NAME_LIMIT} 个字符。`; }
    return normalizeIdentity(name, '') === undefined ? '名称必须是单行，不能包含无效字符。' : '';
  }

  private cleanBio(): string {
    return this.bio.replace(/\r\n?|[\u2028\u2029]/g, '\n').trim();
  }

  private bioError(): string {
    const bio = this.cleanBio();
    if (identityLength(bio) > IDENTITY_BIO_LIMIT) { return `简介最多 ${IDENTITY_BIO_LIMIT} 个字符。`; }
    return normalizeIdentity('你', bio) === undefined ? '简介中包含无效字符。' : '';
  }

  private focusBio(event: SubmitEvent): void {
    if (this.busy) { return; }
    event.keepEditableState();
    if (this.nameError().length > 0) { return; }
    try {
      this.getUIContext().getFocusController().requestFocus('identity-bio-input');
    } catch (_error) {
      // The editor may already be leaving the destination.
    }
  }

  @Builder
  FieldLabel(label: string) {
    Text(label).width('100%').fontSize('16fp').fontWeight(FontWeight.Medium)
      .fontColor($r('app.color.timeline_text_primary'))
  }

  build() {
    Scroll() {
      Column({ space: 16 }) {
        Button('返回', { type: ButtonType.Capsule }).id('identity-back').accessibilityText('返回个人主页')
          .constraintSize({ minWidth: 48, minHeight: 48 }).padding({ left: 14, right: 14, top: 8, bottom: 8 })
          .hoverEffect(HoverEffect.Highlight)
          .fontSize('15fp').fontColor($r('app.color.timeline_text_body'))
          .backgroundColor($r('app.color.timeline_toolbar_button')).enabled(!this.busy).onClick(() => this.onBack())
        Column({ space: 5 }) {
          Text('编辑资料').width('100%').fontSize('28fp').fontWeight(FontWeight.Bold)
            .fontColor($r('app.color.timeline_text_primary'))
          Text('这里编辑的是本机资料，不会更改你的 Threads 账号。').width('100%').fontSize('14fp')
            .fontColor($r('app.color.timeline_text_secondary'))
        }.width('100%').alignItems(HorizontalAlign.Start)
        Column({ space: 6 }) {
          this.FieldLabel('名称（必填）')
          TextInput({ text: this.name, placeholder: '在本机显示的名称' }).id('identity-name-input')
            .width('100%').constraintSize({ minHeight: 52 }).fontSize('16fp')
            .padding({ left: 14, right: 14, top: 10, bottom: 10 }).borderRadius(12)
            .fontColor($r('app.color.timeline_text_primary')).placeholderColor($r('app.color.timeline_text_secondary'))
            .caretColor($r('app.color.timeline_text_primary')).backgroundColor($r('app.color.timeline_surface_muted'))
            .focusBox({ margin: LengthMetrics.vp(-2),
              strokeColor: ColorMetrics.resourceColor($r('app.color.timeline_text_primary')), strokeWidth: LengthMetrics.vp(2) })
            .accessibilityText('名称，必填').accessibilityDescription(this.nameError() || `最多 ${IDENTITY_NAME_LIMIT} 个字符`)
            .enterKeyType(EnterKeyType.Next).onSubmit((_key: EnterKeyType, event: SubmitEvent) => { this.focusBio(event); })
            .enabled(!this.busy).onChange((value: string) => this.onName(value))
          Text(this.fieldCount(this.name.trim(), IDENTITY_NAME_LIMIT)).width('100%').fontSize('13fp')
            .fontColor($r('app.color.timeline_text_secondary'))
          if (this.nameError().length > 0) {
            Text(this.nameError()).id('identity-validation').width('100%').fontSize('14fp')
              .fontColor($r('app.color.timeline_text_primary')).accessibilityLevel('yes')
          }
        }.width('100%').alignItems(HorizontalAlign.Start)
        Column({ space: 6 }) {
          this.FieldLabel('简介（选填）')
          TextArea({ text: this.bio, placeholder: '写一段简单的自我介绍' }).id('identity-bio-input')
            .width('100%').constraintSize({ minHeight: 116, maxHeight: 260 }).fontSize('16fp')
            .padding({ left: 14, right: 14, top: 10, bottom: 10 }).borderRadius(12)
            .fontColor($r('app.color.timeline_text_primary')).placeholderColor($r('app.color.timeline_text_secondary'))
            .caretColor($r('app.color.timeline_text_primary')).backgroundColor($r('app.color.timeline_surface_muted'))
            .focusBox({ margin: LengthMetrics.vp(-2),
              strokeColor: ColorMetrics.resourceColor($r('app.color.timeline_text_primary')), strokeWidth: LengthMetrics.vp(2) })
            .accessibilityText('简介，选填').accessibilityDescription(this.bioError() || `最多 ${IDENTITY_BIO_LIMIT} 个字符`)
            .enabled(!this.busy).onChange((value: string) => this.onBio(value))
          Text(this.fieldCount(this.cleanBio(), IDENTITY_BIO_LIMIT)).width('100%').fontSize('13fp')
            .fontColor($r('app.color.timeline_text_secondary'))
          if (this.bioError().length > 0) {
            Text(this.bioError()).id(this.nameError().length === 0 ? 'identity-validation' : 'identity-bio-validation')
              .width('100%').fontSize('14fp').fontColor($r('app.color.timeline_text_primary')).accessibilityLevel('yes')
          }
        }.width('100%').alignItems(HorizontalAlign.Start)
        if (this.busy || this.message.length > 0) {
          Text(this.busy ? '正在保存本机资料…' : this.message).id('identity-status').width('100%').fontSize('14fp')
            .fontColor($r('app.color.timeline_text_primary')).accessibilityLevel('yes')
            .padding(12).borderRadius(12).backgroundColor($r('app.color.timeline_surface_muted'))
        }
        Button(this.busy ? '正在保存…' : this.message.length > 0 ? '重试保存' : '保存到本机',
          { type: ButtonType.Normal }).id('identity-save')
          .width('100%').constraintSize({ minHeight: 48 }).padding({ left: 14, right: 14, top: 10, bottom: 10 })
          .borderRadius(10).fontSize('16fp').fontWeight(FontWeight.Medium)
          .fontColor($r('app.color.timeline_on_action')).backgroundColor($r('app.color.timeline_action'))
          .hoverEffect(HoverEffect.Highlight)
          .enabled(!this.busy && normalizeIdentity(this.name, this.bio) !== undefined).onClick(() => this.onSave())
      }.width('100%').constraintSize({ maxWidth: PROFILE_MAX_WIDTH }).alignItems(HorizontalAlign.Start)
        .padding({ left: 18, right: 18, top: 16, bottom: 24 })
    }.id('identity-editor').width('100%').height('100%').align(Alignment.Top)
      .scrollBar(BarState.Auto).backgroundColor($r('app.color.timeline_background'))
  }
}
