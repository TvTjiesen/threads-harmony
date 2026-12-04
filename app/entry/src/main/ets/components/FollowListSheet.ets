import { KeyCode } from '@kit.InputKit';
import { NativeRecommendedUser } from '../model/ThreadsNativeClient';
import { ThemeAccent, MotionStyle, accentColorResource, onAccentColorResource,
  motionPresetOf } from '../model/AppearanceConfig';

type FollowTab = 'followers' | 'following';

const FOLLOW_TOUCH_SIZE: ConstraintSizeOptions = { minWidth: 48, minHeight: 48 };
const FOLLOW_ROW_SIZE: ConstraintSizeOptions = { minHeight: 80 };
const FOLLOW_BADGE_STACK: StackOptions = { alignContent: Alignment.BottomEnd };
const FOLLOW_CONTENT_SIZE: ConstraintSizeOptions = { maxWidth: 640 };

@Component
export struct FollowListSheet {
  @Prop title: string = '';
  @Prop activeTab: 'followers' | 'following' = 'followers';
  @Prop users: NativeRecommendedUser[] = [];
  @Prop loading: boolean = false;
  @Prop hasMore: boolean = false;
  @Prop error: string = '';
  @Prop loginRequired: boolean = false;
  @Prop themeAccent: ThemeAccent = 'ink';
  @Prop motionStyle: MotionStyle = 'fluid';
  onSelectTab: (tab: 'followers' | 'following') => void = (_tab: FollowTab): void => {};
  onLoadMore: () => void = (): void => {};
  onRefresh: () => void = (): void => {};
  onOpenAuthor: (username: string, userId: string) => void =
    (_username: string, _userId: string): void => {};
  onOpenLogin: () => void = (): void => {};
  onClose: () => void = (): void => {};

  private tabAnimation(): AnimateParam {
    const animation: AnimateParam = {
      duration: motionPresetOf(this.motionStyle).durationMs,
      curve: Curve.EaseOut
    };
    return animation;
  }

  private initialOf(user: NativeRecommendedUser): string {
    const name: string = user.fullName.trim() || user.username.trim();
    return name.length > 0 ? name.substring(0, 1).toUpperCase() : '·';
  }

  private followerLabel(count: number): string {
    if (!Number.isFinite(count) || count < 0) { return '粉丝数暂不可用'; }
    const value: number = Math.floor(count);
    if (value >= 100000000) { return (value / 100000000).toFixed(1).replace(/\.0$/, '') + ' 亿粉丝'; }
    if (value >= 10000) { return (value / 10000).toFixed(1).replace(/\.0$/, '') + ' 万粉丝'; }
    return value.toString() + ' 位粉丝';
  }

  @Builder
  TabButton(tab: FollowTab, label: string, stableId: string) {
    Button(label).id(stableId).layoutWeight(1).constraintSize(FOLLOW_TOUCH_SIZE)
      .buttonStyle(ButtonStyleMode.TEXTUAL).hoverEffect(HoverEffect.Highlight).borderRadius(24)
      .fontSize('15fp').fontWeight(FontWeight.Medium)
      .fontColor(this.activeTab === tab ? onAccentColorResource(this.themeAccent) :
        $r('app.color.timeline_text_secondary'))
      .backgroundColor(this.activeTab === tab ? accentColorResource(this.themeAccent) : Color.Transparent)
      .animation(this.tabAnimation())
      .accessibilityText(label + (this.activeTab === tab ? '，已选中' : ''))
      .onClick((): void => {
        if (this.activeTab !== tab) { this.onSelectTab(tab); }
      })
  }

  @Builder
  UserRow(user: NativeRecommendedUser) {
    Button() {
      Row() {
        Stack(FOLLOW_BADGE_STACK) {
          Text(this.initialOf(user)).width(48).height(48).borderRadius(24)
            .textAlign(TextAlign.Center).fontSize('20fp').fontWeight(FontWeight.Bold)
            .backgroundColor($r('app.color.timeline_surface_muted'))
            .fontColor(accentColorResource(this.themeAccent))
          if (user.isVerified) {
            Text('✓').width(18).height(18).borderRadius(9).textAlign(TextAlign.Center)
              .fontSize('12fp').fontWeight(FontWeight.Bold)
              .backgroundColor(accentColorResource(this.themeAccent))
              .fontColor(onAccentColorResource(this.themeAccent))
          }
        }.width(48).height(48).accessibilityLevel('no')
        Column() {
          Text('@' + user.username).width('100%').fontSize('16fp').fontWeight(FontWeight.Bold)
            .fontColor($r('app.color.timeline_text_primary')).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
          Text(user.fullName || user.username).width('100%').fontSize('14fp')
            .fontColor($r('app.color.timeline_text_secondary')).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
          Text(this.followerLabel(user.followerCount)).width('100%').fontSize('12fp')
            .fontColor($r('app.color.timeline_text_secondary'))
        }.layoutWeight(1).padding(12).alignItems(HorizontalAlign.Start)
      }.width('100%').alignItems(VerticalAlign.Center)
    }.width('100%').constraintSize(FOLLOW_ROW_SIZE).padding(0)
      .buttonStyle(ButtonStyleMode.TEXTUAL).hoverEffect(HoverEffect.Highlight)
      .backgroundColor(Color.Transparent).borderRadius(16)
      .accessibilityText('@' + user.username + '，' + (user.fullName || user.username) +
        (user.isVerified ? '，已认证，' : '，') + this.followerLabel(user.followerCount))
      .onClick((): void => { this.onOpenAuthor(user.username, user.userId); })
  }

  @Builder
  LoadingState() {
    Column() {
      LoadingProgress().width(32).height(32).color(accentColorResource(this.themeAccent))
      Text(this.users.length > 0 ? '正在加载更多…' : '正在寻找你的连接…')
        .fontSize('14fp').fontColor($r('app.color.timeline_text_secondary')).padding(12)
    }.width('100%').padding(24).accessibilityText('正在加载列表')
  }

  @Builder
  RetryState() {
    Column() {
      // Keep transport diagnostics out of the public-facing panel.
      Text('暂时无法加载列表').fontSize('17fp').fontWeight(FontWeight.Medium)
        .fontColor($r('app.color.timeline_text_primary')).padding(8)
      Text('连接似乎打了个盹，请稍后再试。').fontSize('14fp')
        .fontColor($r('app.color.timeline_text_secondary')).padding(8)
      Button('重新加载').id('follow-sheet-retry').constraintSize(FOLLOW_TOUCH_SIZE)
        .buttonStyle(ButtonStyleMode.TEXTUAL).fontColor(accentColorResource(this.themeAccent))
        .enabled(!this.loading).onClick((): void => { this.onRefresh(); })
    }.width('100%').padding(16)
  }

  build() {
    Column() {
      Row() {
        Text(this.title || (this.activeTab === 'followers' ? '粉丝' : '关注中'))
          .fontSize('22fp').fontWeight(FontWeight.Bold).layoutWeight(1)
          .fontColor($r('app.color.timeline_text_primary'))
        Button('关闭').id('follow-sheet-close').constraintSize(FOLLOW_TOUCH_SIZE)
          .hoverEffect(HoverEffect.Highlight)
          .buttonStyle(ButtonStyleMode.TEXTUAL).fontColor($r('app.color.timeline_text_secondary'))
          .accessibilityText('关闭粉丝与关注列表').onClick((): void => { this.onClose(); })
      }.width('100%').constraintSize(FOLLOW_CONTENT_SIZE).padding(8)
      Row() {
        this.TabButton('followers', '粉丝', 'follow-sheet-tab-followers')
        this.TabButton('following', '关注中', 'follow-sheet-tab-following')
      }.width('100%').constraintSize(FOLLOW_CONTENT_SIZE).padding(4).borderRadius(28)
        .backgroundColor($r('app.color.timeline_surface_muted'))
      Scroll() {
        Column() {
          if (this.loginRequired) {
            Column() {
              Text('连接从这里开始').fontSize('20fp').fontWeight(FontWeight.Bold)
                .fontColor($r('app.color.timeline_text_primary')).padding(8)
              Text('登录后，查看粉丝与正在关注的人。').fontSize('14fp')
                .fontColor($r('app.color.timeline_text_secondary')).padding(8)
              Button('登录 Threads').id('follow-sheet-login').constraintSize(FOLLOW_TOUCH_SIZE)
                .backgroundColor(accentColorResource(this.themeAccent))
                .fontColor(onAccentColorResource(this.themeAccent))
                .onClick((): void => { this.onOpenLogin(); })
            }.width('100%').padding(24)
          } else {
            ForEach(this.users, (user: NativeRecommendedUser): void => {
              this.UserRow(user)
            }, (user: NativeRecommendedUser): string => user.userId || user.username)
            if (this.loading) {
              this.LoadingState()
            } else if (this.error.length > 0) {
              this.RetryState()
            } else if (this.users.length === 0) {
              Column() {
                Text(this.activeTab === 'followers' ? '新的相遇，正在路上' : '从一份好奇开始关注')
                  .fontSize('18fp').fontWeight(FontWeight.Medium)
                  .fontColor($r('app.color.timeline_text_primary')).padding(8)
                Text(this.activeTab === 'followers' ? '有新的粉丝时，会出现在这里。' : '关注的人，会在这里与你相伴。')
                  .fontSize('14fp').fontColor($r('app.color.timeline_text_secondary')).padding(8)
                Button('刷新列表').constraintSize(FOLLOW_TOUCH_SIZE).buttonStyle(ButtonStyleMode.TEXTUAL)
                  .fontColor(accentColorResource(this.themeAccent))
                  .onClick((): void => { this.onRefresh(); })
              }.width('100%').padding(24)
            }
            if (this.hasMore && this.error.length === 0) {
              Button(this.loading ? '正在加载…' : '加载更多').id('follow-sheet-more')
                .width('100%').constraintSize(FOLLOW_TOUCH_SIZE).buttonStyle(ButtonStyleMode.TEXTUAL)
                .fontColor(accentColorResource(this.themeAccent))
                .backgroundColor($r('app.color.timeline_surface_muted')).enabled(!this.loading)
                .onClick((): void => { this.onLoadMore(); })
            }
          }
        }.width('100%').padding(8)
      }.width('100%').constraintSize(FOLLOW_CONTENT_SIZE).layoutWeight(1).scrollBar(BarState.Auto)
    }.width('100%').height('100%').padding(16).alignItems(HorizontalAlign.Center)
      .backgroundColor($r('app.color.timeline_surface'))
      .onKeyEvent((event: KeyEvent): void => {
        if (event.type === KeyType.Down && event.keyCode === KeyCode.KEYCODE_ESCAPE) {
          this.onClose();
          event.stopPropagation();
        }
      })
  }
}
