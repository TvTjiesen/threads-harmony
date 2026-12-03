import { MotionStyle, ThemeAccent, accentColorResource, onAccentColorResource } from '../model/AppearanceConfig';
import { PublicPost, PublicPostPage } from '../model/ThreadsReader';
import { OfficialProfilePage, requestOfficialProfile } from '../model/OfficialThreadsReader';
import { requestDirectThreadsPostsAll } from '../model/ThreadsFederation';
import { LiveThreadsCard, avatarAccentForHandle, isVerifiedThreadsHandle } from './LiveThreadsCard';

@Component
export struct OfficialAuthorSheet {
  @Prop @Watch('usernameChanged') username: string = 'threads';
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
  @State private posts: PublicPost[] = [];
  @State private cursor: string = '';
  @State private sourceMode: 'official' | 'federated' = 'official';
  @State private statusLabel: string = '';
  @State private errorNotice: string = '';
  @State private loading: boolean = false;
  @State private loadingMore: boolean = false;
  @State private refreshing: boolean = false;
  @State private needsLogin: boolean = false;
  private requestVersion: number = 0;
  private mounted: boolean = false;

  aboutToAppear(): void {
    this.mounted = true;
    this.loadProfile(false, false);
  }

  aboutToDisappear(): void {
    this.mounted = false;
    this.requestVersion += 1;
  }

  private usernameChanged(): void {
    if (this.mounted) { this.loadProfile(false, false); }
  }

  private async loadProfile(append: boolean, fromPull: boolean): Promise<void> {
    if (append && (!this.cursor || this.sourceMode !== 'federated')) { return; }
    if ((this.loading || this.loadingMore) && !fromPull) { return; }
    const current: number = ++this.requestVersion;
    this.loading = !append;
    this.loadingMore = append;
    if (fromPull) { this.refreshing = true; }
    if (!append) {
      this.errorNotice = '';
      this.needsLogin = false;
      this.cursor = '';
      this.posts = [];
    }
    try {
      if (append) {
        const page: PublicPostPage = await requestDirectThreadsPostsAll(this.username, this.cursor);
        if (current !== this.requestVersion) { return; }
        this.mergePage(page, true);
      } else {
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
      if (current === this.requestVersion) { this.errorNotice = '暂时无法读取作者主页。'; }
    } finally {
      if (current === this.requestVersion) {
        this.loading = false;
        this.loadingMore = false;
        this.refreshing = false;
      }
    }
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

  @Builder
  ProfileHeading() {
    Row({ space: 14 }) {
      Stack({ alignContent: Alignment.BottomEnd }) {
        Stack() {
          Circle().width(56).height(56).fill(avatarAccentForHandle(this.username))
          Text(this.username.slice(0, 1).toUpperCase() || '@').width(56).height(56)
            .fontSize('24fp').fontWeight(FontWeight.Bold).fontColor($r('app.color.timeline_on_avatar'))
            .textAlign(TextAlign.Center).accessibilityLevel('no')
        }.width(56).height(56)
        if (isVerifiedThreadsHandle(this.username)) {
          Text('✓').width(18).height(18).borderRadius(9)
            .fontSize('12fp').fontWeight(FontWeight.Bold).fontColor(onAccentColorResource(this.themeAccent))
            .textAlign(TextAlign.Center).backgroundColor(accentColorResource(this.themeAccent))
            .border({ width: 1.5, color: $r('app.color.timeline_surface') })
        }
      }.width(56).height(56)
      Column({ space: 4 }) {
        Row({ space: 8 }) {
          Text('@' + this.username).fontSize('21fp').fontWeight(FontWeight.Bold)
            .fontColor($r('app.color.timeline_text_primary'))
          if (isVerifiedThreadsHandle(this.username)) {
            Text('✓').fontSize('12fp').fontWeight(FontWeight.Bold)
              .fontColor(onAccentColorResource(this.themeAccent)).padding({ left: 5, right: 5, top: 2, bottom: 2 })
              .backgroundColor(accentColorResource(this.themeAccent)).borderRadius(8)
          }
        }.width('100%').alignItems(VerticalAlign.Center)
        Text(this.statusLabel || '正在读取公开主页…').id('official-author-status')
          .width('100%').fontSize('13fp').wordBreak(WordBreak.BREAK_WORD)
          .fontColor($r('app.color.timeline_text_secondary'))
      }.layoutWeight(1).alignItems(HorizontalAlign.Start)
    }.width('100%').padding({ top: 12, bottom: 14 })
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
              Text('暂时没有可显示的帖子。').id('official-author-empty')
                .width('100%').fontSize('14fp').fontColor($r('app.color.timeline_text_secondary'))
                .padding({ top: 12, bottom: 20 })
            }
          }
          ForEach(this.posts, (item: PublicPost): void => {
            ListItem() {
              LiveThreadsCard({ post: item, themeAccent: this.themeAccent, motionStyle: this.motionStyle,
                liked: this.likedKeys.includes(item.id), saved: this.savedKeys.includes(item.id),
                onOpenPost: this.onOpenPost, onToggleLike: this.onToggleLike,
                onToggleSave: this.onToggleSave, onShare: this.onShare })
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
  }
}
