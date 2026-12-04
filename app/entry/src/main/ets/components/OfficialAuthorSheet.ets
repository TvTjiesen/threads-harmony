import { LengthMetrics } from '@kit.ArkUI';
import { MotionStyle, ThemeAccent, accentColorResource, onAccentColorResource } from '../model/AppearanceConfig';
import { PublicPost, PublicPostPage } from '../model/ThreadsReader';
import { OfficialAccountProfilePage, OfficialProfilePage, isOfficialMediaUrl, requestOfficialProfile } from '../model/OfficialThreadsReader';
import { fetchNativeAuthorPosts, fetchNativeAuthorProfile, mutateNativeFollow, NativeProfileSummary,
  NativeWriteResult, fetchNativeProfileReplies, fetchNativeFollowers, fetchNativeFollowing,
  NativeFollowListPage, NativeRecommendedUser } from '../model/ThreadsNativeClient';
import { SESSION_LOGGED_IN_KEY } from '../model/ThreadsSessionManager';
import { requestDirectThreadsPostsAll } from '../model/ThreadsFederation';
import { LiveThreadsCard, avatarAccentForHandle, isVerifiedThreadsHandle } from './LiveThreadsCard';
import { FollowListSheet } from './FollowListSheet';

@Component
export struct OfficialAuthorSheet {
  @Prop @Watch('usernameChanged') username: string = 'threads';
  @Prop @Watch('usernameChanged') userId: string = '';
  @Prop themeAccent: ThemeAccent = 'ink';
  @Prop motionStyle: MotionStyle = 'fluid';
  @Prop likedKeys: string[] = [];
  @Prop savedKeys: string[] = [];
  onClose: () => void = (): void => {};
  onOpenPost: (post: PublicPost) => void = (_post: PublicPost): void => {};
  onToggleLike: (post: PublicPost) => void = (_post: PublicPost): void => {};
  onToggleSave: (post: PublicPost) => void = (_post: PublicPost): void => {};
  onShare: (post: PublicPost) => void = (_post: PublicPost): void => {};
  onOpenLogin: () => void = (): void => {};
  onOpenAuthor: (username: string) => void = (_username: string): void => {};
  @StorageProp(SESSION_LOGGED_IN_KEY) @Watch('sessionChanged') private sessionLoggedIn: boolean = false;
  @State private posts: PublicPost[] = [];
  @State private cursor: string = '';
  @State private sourceMode: 'native' | 'official' | 'federated' = 'official';
  @State private statusLabel: string = '';
  @State private errorNotice: string = '';
  @State private loading: boolean = false;
  @State private loadingMore: boolean = false;
  @State private refreshing: boolean = false;
  @State private needsLogin: boolean = false;
  @State private resolvedUserId: string = '';
  @State private authorName: string = '';
  @State private authorBio: string = '';
  @State private authorVerified: boolean = false;
  @State private profileLoaded: boolean = false;
  @State private followerCount: number = 0;
  @State private isFollowing: boolean = false;
  @State private followBusy: boolean = false;
  @State private followNotice: string = '';
  @State private originalsOnly: boolean = false;
  @State private repliesSelected: boolean = false;
  @State private followSheetOpen: boolean = false;
  @State private followSheetTab: 'followers' | 'following' = 'followers';
  @State private followUsers: NativeRecommendedUser[] = [];
  @State private followCursor: string = '';
  @State private followHasMore: boolean = false;
  @State private followLoading: boolean = false;
  @State private followError: string = '';
  @State private followLoginRequired: boolean = false;
  private requestVersion: number = 0;
  private followRequestVersion: number = 0;
  private mounted: boolean = false;

  aboutToAppear(): void {
    this.mounted = true;
    this.loadProfile(false, false);
  }

  aboutToDisappear(): void {
    this.mounted = false;
    this.requestVersion += 1;
    this.resetFollowSheet();
  }

  private usernameChanged(): void {
    this.resetFollowSheet();
    this.resolvedUserId = this.userId.trim();
    if (this.mounted) { this.loadProfile(false, false); }
  }

  private sessionChanged(): void {
    this.resetFollowSheet();
    if (this.mounted) { this.loadProfile(false, false); }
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
    const targetId: string = (this.resolvedUserId || this.userId).trim();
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
    this.followLoading = !this.followLoginRequired && targetId.length > 0;
    if (this.followLoginRequired) { return; }
    if (!targetId) {
      this.followError = '暂未获取作者资料，请稍后重试。';
      return;
    }
    try {
      const page: NativeFollowListPage = tab === 'followers' ?
        await fetchNativeFollowers(targetId, cursor) : await fetchNativeFollowing(targetId, cursor);
      if (!this.mounted || !this.followSheetOpen || current !== this.followRequestVersion ||
        tab !== this.followSheetTab || !this.sessionLoggedIn || targetId !== (this.resolvedUserId || this.userId).trim()) { return; }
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
        tab === this.followSheetTab && this.sessionLoggedIn && targetId === (this.resolvedUserId || this.userId).trim()) {
        this.followError = '暂时无法读取列表，请稍后重试。';
      }
    } finally {
      if (this.mounted && current === this.followRequestVersion) { this.followLoading = false; }
    }
  }

  private selectAuthorTab(showReplies: boolean, showOriginals: boolean): void {
    const changed: boolean = this.repliesSelected !== showReplies;
    this.repliesSelected = showReplies;
    this.originalsOnly = showOriginals;
    if (changed && this.mounted) { this.loadProfile(false, false); }
  }

  private async toggleFollowAuthor(): Promise<void> {
    if (this.followBusy) { return; }
    if (!this.sessionLoggedIn) {
      this.onOpenLogin();
      return;
    }
    const targetId: string = this.resolvedUserId || this.userId;
    if (!targetId) {
      this.followNotice = '暂未获取该作者的官方编号，无法关注。';
      return;
    }
    const next: boolean = !this.isFollowing;
    this.isFollowing = next;
    this.followBusy = true;
    this.followNotice = '';
    try {
      const res: NativeWriteResult = await mutateNativeFollow(targetId, next);
      if (!res.ok) {
        this.isFollowing = !next;
        this.followNotice = res.error;
      }
    } catch (_error) {
      this.isFollowing = !next;
      this.followNotice = '关注状态未能同步，已自动回滚。';
    } finally {
      this.followBusy = false;
    }
  }

  private async loadProfile(append: boolean, fromPull: boolean): Promise<void> {
    if (!this.mounted) { return; }
    if (append && (!this.cursor || (this.sourceMode !== 'federated' && this.sourceMode !== 'native'))) { return; }
    if ((this.loading || this.loadingMore) && append) { return; }
    const targetId: string = (this.resolvedUserId || this.userId).trim();
    const requestedCursor: string = append ? this.cursor : '';
    const current: number = ++this.requestVersion;
    this.loading = !append;
    this.loadingMore = append;
    this.refreshing = fromPull;
    if (!append) {
      this.errorNotice = '';
      this.needsLogin = false;
      this.cursor = '';
      this.posts = [];
      this.resolvedUserId = targetId;
      this.statusLabel = this.repliesSelected ? 'Threads 账号直连回复' : '';
      this.authorName = '';
      this.authorBio = '';
      this.authorVerified = false;
      this.profileLoaded = false;
      this.followerCount = 0;
      this.isFollowing = false;
      this.followNotice = '';
    }
    try {
      if (this.repliesSelected && !this.sessionLoggedIn) {
        this.needsLogin = true;
        this.errorNotice = '登录 Threads 后即可查看该作者的真实回复。';
        this.posts = [];
        this.cursor = '';
        return;
      }
      if (this.repliesSelected && !targetId) {
        this.errorNotice = '暂未获取该作者的官方编号，请从实时串文打开作者主页后重试。';
        return;
      }
      if (append && this.sourceMode === 'native' && targetId) {
        const nextNative: OfficialAccountProfilePage = this.repliesSelected ?
          await fetchNativeProfileReplies(targetId, requestedCursor) : await fetchNativeAuthorPosts(targetId, requestedCursor);
        if (current !== this.requestVersion) { return; }
        if (!nextNative.error && nextNative.pagination !== 'login_required') {
          this.mergePosts(nextNative.posts, nextNative.nextCursor !== requestedCursor ? nextNative.nextCursor : '', true,
            this.repliesSelected ? 'Threads 账号直连回复' : 'Threads 账号直连主页');
        } else {
          this.needsLogin = nextNative.pagination === 'login_required';
          this.errorNotice = nextNative.error || 'Threads 会话已过期，请重新登录后刷新。';
          if (this.repliesSelected && this.needsLogin) {
            this.posts = [];
            this.cursor = '';
          }
        }
      } else if (append) {
        const page: PublicPostPage = await requestDirectThreadsPostsAll(this.username, this.cursor);
        if (current !== this.requestVersion) { return; }
        this.mergePage(page, true);
      } else {
        if (this.sessionLoggedIn && targetId) {
          const summary: NativeProfileSummary = await fetchNativeAuthorProfile(targetId);
          if (current !== this.requestVersion) { return; }
          if (!summary.error) {
            this.resolvedUserId = summary.userId || targetId;
            this.authorName = summary.fullName;
            this.authorBio = summary.bio;
            this.authorVerified = summary.isVerified;
            this.profileLoaded = true;
            this.followerCount = summary.followerCount;
            this.isFollowing = summary.isFollowing;
          }
          const nativeTargetId: string = this.resolvedUserId || targetId;
          const nativePosts: OfficialAccountProfilePage = this.repliesSelected ?
            await fetchNativeProfileReplies(nativeTargetId, '') : await fetchNativeAuthorPosts(nativeTargetId, '');
          if (current !== this.requestVersion) { return; }
          if (!nativePosts.error && nativePosts.pagination !== 'login_required') {
            this.sourceMode = 'native';
            this.mergePosts(nativePosts.posts, nativePosts.nextCursor, false,
              this.repliesSelected ? 'Threads 账号直连回复' : 'Threads 账号直连主页');
            return;
          }
          if (this.repliesSelected) {
            this.needsLogin = nativePosts.pagination === 'login_required';
            this.errorNotice = nativePosts.error || 'Threads 会话已过期，请重新登录后刷新回复。';
            return;
          }
        }
        const official: OfficialProfilePage = await requestOfficialProfile(this.username);
        if (current !== this.requestVersion) { return; }
        this.needsLogin = official.pagination === 'login_required';
        if (official.posts.length > 0 && !official.error) {
          this.posts = official.posts;
          this.sourceMode = 'official';
          this.cursor = '';
          this.statusLabel = 'Threads 官方公开主页';
          this.errorNotice = '';
        } else {
          const page: PublicPostPage = await requestDirectThreadsPostsAll(this.username, '');
          if (current !== this.requestVersion) { return; }
          this.sourceMode = 'federated';
          this.mergePage(page, false);
          if (this.posts.length === 0 && !this.errorNotice && official.error) {
            this.errorNotice = official.error;
          }
        }
      }
    } catch (_error) {
      if (current === this.requestVersion) {
        this.errorNotice = this.repliesSelected ? '暂时无法读取作者回复，请稍后刷新。' : '暂时无法读取作者主页。';
      }
    } finally {
      if (current === this.requestVersion) {
        this.loading = false;
        this.loadingMore = false;
        this.refreshing = false;
      }
    }
  }

  private mergePosts(incoming: PublicPost[], nextCursor: string, append: boolean, label: string): void {
    const combined: PublicPost[] = append ? this.posts.slice() : [];
    const seen: Set<string> = new Set<string>(combined.map((item: PublicPost): string => item.permalink || item.id));
    for (const item of incoming) {
      const key: string = item.permalink || item.id;
      if (!seen.has(key)) { seen.add(key); combined.push(item); }
    }
    this.posts = combined;
    this.cursor = nextCursor;
    this.errorNotice = '';
    this.statusLabel = label;
  }

  private mergePage(page: PublicPostPage, append: boolean): void {
    const combined: PublicPost[] = append ? this.posts.slice() : [];
    const seen: Set<string> = new Set<string>(combined.map((item: PublicPost): string => item.permalink || item.id));
    for (const item of page.posts) {
      const key: string = item.permalink || item.id;
      if (!seen.has(key)) { seen.add(key); combined.push(item); }
    }
    this.posts = combined;
    this.cursor = page.nextCursor;
    this.errorNotice = page.error;
    this.statusLabel = 'Threads 联邦公开主页';
  }

  private authorAvatarUrl(): string {
    const handle: string = this.username.trim().toLowerCase();
    for (const post of this.posts) {
      const avatarUrl: string = post.avatarUrl ?? '';
      if (post.username.toLowerCase() === handle && isOfficialMediaUrl(avatarUrl)) { return avatarUrl; }
    }
    return '';
  }

  private verifiedAuthor(): boolean {
    if (this.profileLoaded) { return this.authorVerified; }
    const handle: string = this.username.trim().toLowerCase();
    for (const post of this.posts) {
      if (post.username.toLowerCase() === handle && post.isVerified !== undefined) { return post.isVerified === true; }
    }
    return isVerifiedThreadsHandle(this.username);
  }

  private hasOriginalPosts(): boolean {
    return this.posts.some((post: PublicPost): boolean => (post.repostedBy ?? '').trim().length === 0);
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
        this.onOpenLogin();
      },
      onClose: (): void => { this.resetFollowSheet(); } })
  }

  @Builder
  ProfileHeading() {
    Column({ space: 12 }) {
      Row({ space: 14 }) {
        Stack({ alignContent: Alignment.BottomEnd }) {
          Stack() {
            Circle().width(56).height(56).fill(avatarAccentForHandle(this.username))
            Text(this.username.slice(0, 1).toUpperCase() || '@').width(56).height(56)
              .fontSize('24fp').fontWeight(FontWeight.Bold).fontColor($r('app.color.timeline_on_avatar'))
              .textAlign(TextAlign.Center).accessibilityLevel('no')
            if (this.authorAvatarUrl().length > 0) {
              Image(this.authorAvatarUrl()).width(56).height(56).objectFit(ImageFit.Cover)
                .borderRadius(28).clip(true).accessibilityLevel('no')
            }
          }.width(56).height(56)
          if (this.verifiedAuthor()) {
            Text('✓').width(18).height(18).borderRadius(9)
              .fontSize('12fp').fontWeight(FontWeight.Bold).fontColor(onAccentColorResource(this.themeAccent))
              .textAlign(TextAlign.Center).backgroundColor(accentColorResource(this.themeAccent))
              .border({ width: 1.5, color: $r('app.color.timeline_surface') }).accessibilityText('已认证作者')
          }
        }.width(56).height(56)
        Column({ space: 4 }) {
          Text(this.authorName || this.username).width('100%').fontSize('21fp').fontWeight(FontWeight.Bold)
            .wordBreak(WordBreak.BREAK_WORD).fontColor($r('app.color.timeline_text_primary'))
          Text('@' + this.username).width('100%').fontSize('14fp').wordBreak(WordBreak.BREAK_WORD)
            .fontColor($r('app.color.timeline_text_secondary'))
        }.layoutWeight(1).alignItems(HorizontalAlign.Start)
      }.width('100%').alignItems(VerticalAlign.Top)
      Flex({ wrap: FlexWrap.Wrap, space: { main: LengthMetrics.vp(12), cross: LengthMetrics.vp(8) } }) {
        if (this.profileLoaded) {
          Button(`${this.followerCount} 位粉丝`, { type: ButtonType.Normal }).id('official-author-open-followers')
            .buttonStyle(ButtonStyleMode.TEXTUAL).constraintSize({ minWidth: 48, minHeight: 48 }).padding(8)
            .fontSize('14fp').fontWeight(FontWeight.Medium).fontColor($r('app.color.timeline_text_primary'))
            .accessibilityText('查看 @' + this.username + ' 的粉丝')
            .onClick((): void => { this.openFollowSheet('followers'); })
        }
        Button('关注中', { type: ButtonType.Normal }).id('official-author-open-following')
          .buttonStyle(ButtonStyleMode.TEXTUAL).constraintSize({ minWidth: 48, minHeight: 48 }).padding(8)
          .fontSize('14fp').fontColor($r('app.color.timeline_text_secondary'))
          .accessibilityText('查看 @' + this.username + ' 关注的人')
          .onClick((): void => { this.openFollowSheet('following'); })
        if (this.resolvedUserId.length > 0) {
          Button(this.followBusy ? '同步中…' : this.isFollowing ? '已关注' : '关注', { type: ButtonType.Capsule })
            .id('official-author-follow').buttonStyle(ButtonStyleMode.TEXTUAL)
            .constraintSize({ minWidth: 88, minHeight: 44 }).padding({ left: 16, right: 16 })
            .fontSize('14fp').fontWeight(FontWeight.Medium).accessibilitySelected(this.isFollowing)
            .backgroundColor(this.isFollowing ? $r('app.color.timeline_surface_muted') : accentColorResource(this.themeAccent))
            .fontColor(this.isFollowing ? $r('app.color.timeline_text_primary') : onAccentColorResource(this.themeAccent))
            .enabled(!this.followBusy).onClick((): void => { this.toggleFollowAuthor(); })
        }
      }.width('100%')
      if (this.authorBio.length > 0) {
        Text(this.authorBio).width('100%').fontSize('15fp').wordBreak(WordBreak.BREAK_WORD)
          .fontColor($r('app.color.timeline_text_body'))
      }
      Text(this.statusLabel || '正在读取公开主页…').id('official-author-status')
        .width('100%').fontSize('13fp').wordBreak(WordBreak.BREAK_WORD)
        .fontColor($r('app.color.timeline_text_secondary'))
      if (this.followNotice.length > 0) {
        Text(this.followNotice).width('100%').fontSize('13fp').wordBreak(WordBreak.BREAK_WORD)
          .fontColor($r('app.color.timeline_text_secondary'))
      }
    }.width('100%').alignItems(HorizontalAlign.Start).padding({ top: 12, bottom: 14 })
  }

  @Builder
  PostFilters() {
    Row({ space: 8 }) {
      Button('全部串文', { type: ButtonType.Capsule }).id('official-author-filter-all')
        .layoutWeight(1).constraintSize({ minHeight: 48 }).padding({ left: 12, right: 12, top: 8, bottom: 8 })
        .fontSize('14fp').fontWeight(this.repliesSelected || this.originalsOnly ? FontWeight.Medium : FontWeight.Bold)
        .labelStyle({ maxLines: 2 }).buttonStyle(ButtonStyleMode.TEXTUAL)
        .backgroundColor(this.repliesSelected || this.originalsOnly ? $r('app.color.timeline_surface_muted') : accentColorResource(this.themeAccent))
        .fontColor(this.repliesSelected || this.originalsOnly ? $r('app.color.timeline_text_primary') : onAccentColorResource(this.themeAccent))
        .accessibilitySelected(!this.repliesSelected && !this.originalsOnly)
        .onClick((): void => { this.selectAuthorTab(false, false); })
      Button('仅看原创', { type: ButtonType.Capsule }).id('official-author-filter-originals')
        .layoutWeight(1).constraintSize({ minHeight: 48 }).padding({ left: 12, right: 12, top: 8, bottom: 8 })
        .fontSize('14fp').fontWeight(!this.repliesSelected && this.originalsOnly ? FontWeight.Bold : FontWeight.Medium)
        .labelStyle({ maxLines: 2 }).buttonStyle(ButtonStyleMode.TEXTUAL)
        .backgroundColor(!this.repliesSelected && this.originalsOnly ? accentColorResource(this.themeAccent) : $r('app.color.timeline_surface_muted'))
        .fontColor(!this.repliesSelected && this.originalsOnly ? onAccentColorResource(this.themeAccent) : $r('app.color.timeline_text_primary'))
        .accessibilitySelected(!this.repliesSelected && this.originalsOnly)
        .onClick((): void => { this.selectAuthorTab(false, true); })
      Button('回复', { type: ButtonType.Capsule }).id('official-author-tab-replies')
        .layoutWeight(1).constraintSize({ minHeight: 48 }).padding({ left: 12, right: 12, top: 8, bottom: 8 })
        .fontSize('14fp').fontWeight(this.repliesSelected ? FontWeight.Bold : FontWeight.Medium)
        .labelStyle({ maxLines: 2 }).buttonStyle(ButtonStyleMode.TEXTUAL)
        .backgroundColor(this.repliesSelected ? accentColorResource(this.themeAccent) : $r('app.color.timeline_surface_muted'))
        .fontColor(this.repliesSelected ? onAccentColorResource(this.themeAccent) : $r('app.color.timeline_text_primary'))
        .accessibilitySelected(this.repliesSelected).onClick((): void => { this.selectAuthorTab(true, false); })
    }.id('official-author-filters').width('100%').alignItems(VerticalAlign.Top).padding({ bottom: 8 })
  }

  @Builder
  OriginalPostsNotice() {
    if (!this.repliesSelected && this.originalsOnly && this.posts.length > 0 && !this.hasOriginalPosts() && !this.loading) {
      ListItem() {
        Text(this.cursor ? '已加载的串文均为转发，可继续加载更多或切换到全部串文。' : '暂时没有可显示的原创串文。')
          .id('official-author-filter-empty').width('100%').fontSize('14fp').wordBreak(WordBreak.BREAK_WORD)
          .fontColor($r('app.color.timeline_text_secondary')).padding({ top: 12, bottom: 20 })
      }
    }
  }

  @Builder
  ProfileNotice() {
    Column({ space: 8 }) {
      Text(this.errorNotice || '此账号主页需要正常登录后才能继续查看。')
        .id('official-author-error').width('100%').fontSize('14fp')
        .wordBreak(WordBreak.BREAK_WORD).fontColor($r('app.color.timeline_text_body'))
      Row({ space: 8 }) {
        Button('重试').id('official-author-retry').buttonStyle(ButtonStyleMode.TEXTUAL)
          .constraintSize({ minHeight: 48 }).enabled(!this.loading && !this.loadingMore)
          .onClick((): void => { this.loadProfile(false, false); })
        Button('登录 Threads').id('official-author-login').buttonStyle(ButtonStyleMode.TEXTUAL)
          .constraintSize({ minHeight: 48 }).backgroundColor(accentColorResource(this.themeAccent))
          .fontColor(onAccentColorResource(this.themeAccent)).onClick((): void => { this.onOpenLogin(); })
      }.width('100%')
    }.width('100%').alignItems(HorizontalAlign.Start).padding(14)
      .backgroundColor($r('app.color.timeline_surface_muted')).borderRadius(16)
  }

  build() {
    Column() {
      Row({ space: 8 }) {
        Button() {
          SymbolGlyph($r('sys.symbol.chevron_left')).fontSize('20vp')
            .fontColor([$r('app.color.timeline_text_primary')])
        }.id('official-author-back').constraintSize({ minWidth: 48, minHeight: 48 })
          .buttonStyle(ButtonStyleMode.TEXTUAL).accessibilityText('返回')
          .onClick((): void => { this.onClose(); })
        Text('个人主页').layoutWeight(1).fontSize('20fp').fontWeight(FontWeight.Bold)
          .fontColor($r('app.color.timeline_text_primary'))
        Button() {
          SymbolGlyph($r('sys.symbol.arrow_clockwise')).fontSize('18vp')
            .fontColor([$r('app.color.timeline_text_secondary')])
        }.id('official-author-refresh').constraintSize({ minWidth: 48, minHeight: 48 })
          .buttonStyle(ButtonStyleMode.TEXTUAL).accessibilityText('刷新主页')
          .enabled(!this.loading && !this.loadingMore).onClick((): void => { this.loadProfile(false, false); })
      }.width('100%').padding({ left: 12, right: 12 })
      Divider().strokeWidth(0.5).color($r('app.color.timeline_border'))
      Refresh({ refreshing: $$this.refreshing }) {
        List({ space: 8 }) {
          ListItem() { this.ProfileHeading() }
          ListItem() { this.PostFilters() }
          if ((this.errorNotice || this.needsLogin) && this.posts.length === 0 && !this.loading) {
            ListItem() { this.ProfileNotice() }
          } else if (this.loading && this.posts.length === 0) {
            ListItem() {
              Row({ space: 12 }) {
                Circle().width(56).height(56).fill($r('app.color.timeline_surface_muted'))
                Column({ space: 8 }) {
                  Column().width(150).height(16).borderRadius(8)
                    .backgroundColor($r('app.color.timeline_surface_muted'))
                  Column().width(100).height(12).borderRadius(6)
                    .backgroundColor($r('app.color.timeline_surface_muted'))
                }.alignItems(HorizontalAlign.Start)
              }.width('100%').padding({ top: 10, bottom: 18 })
            }
          } else if (this.posts.length === 0 && !this.loading) {
            ListItem() {
              Text(this.repliesSelected ? '暂时没有可显示的回复。' : '暂时没有可显示的帖子。').id('official-author-empty')
                .width('100%').fontSize('14fp').fontColor($r('app.color.timeline_text_secondary'))
                .padding({ top: 12, bottom: 20 })
            }
          }
          this.OriginalPostsNotice()
          ForEach(this.posts, (item: PublicPost): void => {
            if (this.repliesSelected || !this.originalsOnly || (item.repostedBy ?? '').trim().length === 0) {
              ListItem() {
                LiveThreadsCard({ post: item, themeAccent: this.themeAccent, motionStyle: this.motionStyle,
                  liked: this.likedKeys.includes(item.id), saved: this.savedKeys.includes(item.id),
                  onOpenPost: this.onOpenPost, onToggleLike: this.onToggleLike,
                  onToggleSave: this.onToggleSave, onShare: this.onShare })
              }
            }
          }, (item: PublicPost): string => item.id + ':' + item.permalink)
          if (this.cursor || this.loadingMore || this.errorNotice) {
            ListItem() {
              Column({ space: 8 }) {
                if (this.errorNotice && this.posts.length > 0) {
                  Text(this.errorNotice).id('official-author-more-error').width('100%')
                    .fontSize('14fp').fontColor($r('app.color.timeline_text_secondary'))
                }
                if (this.cursor) {
                  Button(this.loadingMore ? '加载中…' : '加载更多').id('official-author-more')
                    .buttonStyle(ButtonStyleMode.TEXTUAL).constraintSize({ minHeight: 48 })
                    .enabled(!this.loading && !this.loadingMore)
                    .onClick((): void => { this.loadProfile(true, false); })
                }
              }.width('100%').alignItems(HorizontalAlign.Center).padding({ top: 8, bottom: 18 })
            }
          }
        }.id('official-author-list').width('100%').layoutWeight(1).scrollBar(BarState.Auto)
          .padding({ left: 16, right: 16, bottom: 20 })
          .onReachEnd((): void => {
            if (this.cursor && !this.loading && !this.loadingMore) { this.loadProfile(true, false); }
          })
      }.width('100%').layoutWeight(1).onRefreshing((): void => { this.loadProfile(false, true); })
    }.width('100%').height('100%').backgroundColor($r('app.color.timeline_surface'))
      .bindSheet(this.followSheetOpen, this.FollowListSheetBuilder(), {
        height: SheetSize.LARGE, dragBar: true, backgroundColor: $r('app.color.timeline_surface'),
        onDisappear: (): void => { this.resetFollowSheet(); }
      })
  }
}
