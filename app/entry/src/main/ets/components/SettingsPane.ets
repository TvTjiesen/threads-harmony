import { LengthMetrics } from '@kit.ArkUI';
import { accentColorResource, AccentPalette, accentPaletteOf, MotionPreset, MotionStyle, motionPresetOf,
  onAccentColorResource, ThemeAccent, ThemeMode, ThemeModeOption, THEME_MODE_OPTIONS, ACCENT_PALETTES, MOTION_PRESETS }
  from '../model/AppearanceConfig';

@Component
export struct SettingsPane {
  @Prop themeMode: ThemeMode = 'system';
  @Prop themeAccent: ThemeAccent = 'ink';
  @Prop motionStyle: MotionStyle = 'fluid';
  @Prop appearanceReady: boolean = false;
  @Prop appearanceSaving: boolean = false;
  @Prop appearanceWarning: string = '';
  @Prop openingWeb: boolean = false;
  @Prop hiddenCount: number = 0;
  @Prop libraryBusy: boolean = false;
  onThemeModeChange: (mode: ThemeMode) => void = (_mode: ThemeMode): void => {};
  onThemeAccentChange: (accent: ThemeAccent) => void = (_accent: ThemeAccent): void => {};
  onMotionStyleChange: (style: MotionStyle) => void = (_style: MotionStyle): void => {};
  onRestoreHidden: () => void = (): void => {};
  onClose: () => void = () => {};
  onWeb: () => void = () => {};

  @Builder
  SectionTitle(title: string) {
    Text(title).width('100%').fontSize('19fp').fontWeight(FontWeight.Bold)
      .fontColor($r('app.color.timeline_text_primary')).textAlign(TextAlign.Start)
  }

  @Builder
  SettingNote(title: string, description: string) {
    Column({ space: 4 }) {
      Text(title).width('100%').fontSize('16fp').fontWeight(FontWeight.Medium)
        .fontColor($r('app.color.timeline_text_primary')).textAlign(TextAlign.Start)
      Text(description).width('100%').fontSize('14fp')
        .fontColor($r('app.color.timeline_text_secondary')).textAlign(TextAlign.Start)
    }.width('100%').alignItems(HorizontalAlign.Start)
  }

  @Builder
  ThemeModeChoice(option: ThemeModeOption) {
    Button() {
      Text(option.label).fontSize('14fp').wordBreak(WordBreak.BREAK_WORD)
        .fontColor(this.themeMode === option.id ? onAccentColorResource(this.themeAccent) :
          $r('app.color.timeline_text_primary'))
    }.id('settings-theme-mode-' + option.id).buttonStyle(ButtonStyleMode.TEXTUAL)
      .constraintSize({ minHeight: 48, maxWidth: '100%' }).padding({ left: 12, right: 12, top: 8, bottom: 8 })
      .backgroundColor(this.themeMode === option.id ? accentColorResource(this.themeAccent) :
        $r('app.color.timeline_surface_muted'))
      .animation({
        duration: this.appearanceReady ? motionPresetOf(this.motionStyle).durationMs : 0,
        curve: Curve.EaseOut
      })
      .enabled(this.appearanceReady && !this.appearanceSaving)
      .onClick(() => this.onThemeModeChange(option.id))
  }

  @Builder
  ThemeAccentChoice(option: AccentPalette) {
    Button() {
      Row({ space: 8 }) {
        Circle().width(12).height(12).fill(accentColorResource(option.id))
        Text(option.label).fontSize('14fp').wordBreak(WordBreak.BREAK_WORD)
          .fontColor(this.themeAccent === option.id ? onAccentColorResource(this.themeAccent) :
            $r('app.color.timeline_text_primary'))
      }
    }.id('settings-theme-accent-' + option.id).buttonStyle(ButtonStyleMode.TEXTUAL)
      .constraintSize({ minHeight: 48, maxWidth: '100%' }).padding({ left: 12, right: 12, top: 8, bottom: 8 })
      .backgroundColor(this.themeAccent === option.id ? accentColorResource(this.themeAccent) :
        $r('app.color.timeline_surface_muted'))
      .animation({
        duration: this.appearanceReady ? motionPresetOf(this.motionStyle).durationMs : 0,
        curve: Curve.EaseOut
      })
      .enabled(this.appearanceReady && !this.appearanceSaving)
      .onClick(() => this.onThemeAccentChange(option.id))
  }

  @Builder
  MotionStyleChoice(option: MotionPreset) {
    Button() {
      Text(option.label).fontSize('14fp').wordBreak(WordBreak.BREAK_WORD)
        .fontColor(this.motionStyle === option.id ? onAccentColorResource(this.themeAccent) :
          $r('app.color.timeline_text_primary'))
    }.id('settings-motion-' + option.id).buttonStyle(ButtonStyleMode.TEXTUAL)
      .constraintSize({ minHeight: 48, maxWidth: '100%' }).padding({ left: 12, right: 12, top: 8, bottom: 8 })
      .backgroundColor(this.motionStyle === option.id ? accentColorResource(this.themeAccent) :
        $r('app.color.timeline_surface_muted'))
      .animation({
        duration: this.appearanceReady ? motionPresetOf(this.motionStyle).durationMs : 0,
        curve: Curve.EaseOut
      })
      .enabled(this.appearanceReady && !this.appearanceSaving)
      .onClick(() => this.onMotionStyleChange(option.id))
  }

  @Builder
  Appearance() {
    Column({ space: 14 }) {
      this.SectionTitle('外观')
      this.SettingNote('主题与动效', '外观、强调色和动效风格可分别自定义。跟随系统会自动适配深浅色。')
      Divider().color($r('app.color.timeline_border'))
      Column({ space: 8 }) {
        Text('外观模式').width('100%').fontSize('16fp').fontWeight(FontWeight.Medium)
          .fontColor($r('app.color.timeline_text_primary'))
        Flex({ wrap: FlexWrap.Wrap, space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(8) } }) {
          ForEach(THEME_MODE_OPTIONS, (option: ThemeModeOption) => {
            this.ThemeModeChoice(option)
          }, (option: ThemeModeOption) => option.id)
        }.width('100%')
      }.width('100%').alignItems(HorizontalAlign.Start)
      Column({ space: 8 }) {
        Text('主题配色').width('100%').fontSize('16fp').fontWeight(FontWeight.Medium)
          .fontColor($r('app.color.timeline_text_primary'))
        Flex({ wrap: FlexWrap.Wrap, space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(8) } }) {
          ForEach(ACCENT_PALETTES, (option: AccentPalette) => {
            this.ThemeAccentChoice(option)
          }, (option: AccentPalette) => option.id)
        }.width('100%')
        Text(accentPaletteOf(this.themeAccent).description).id('settings-theme-accent-desc')
          .width('100%').fontSize('14fp').wordBreak(WordBreak.BREAK_WORD)
          .fontColor($r('app.color.timeline_text_secondary'))
      }.width('100%').alignItems(HorizontalAlign.Start)
      Column({ space: 8 }) {
        Text('动效风格').width('100%').fontSize('16fp').fontWeight(FontWeight.Medium)
          .fontColor($r('app.color.timeline_text_primary'))
        Flex({ wrap: FlexWrap.Wrap, space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(8) } }) {
          ForEach(MOTION_PRESETS, (option: MotionPreset) => {
            this.MotionStyleChoice(option)
          }, (option: MotionPreset) => option.id)
        }.width('100%')
        Text(motionPresetOf(this.motionStyle).description + ' · 时长 ' +
          motionPresetOf(this.motionStyle).durationMs + ' 毫秒')
          .id('settings-motion-desc').width('100%').fontSize('14fp').wordBreak(WordBreak.BREAK_WORD)
          .fontColor($r('app.color.timeline_text_secondary'))
        if (!this.appearanceReady) {
          Text('正在读取本机偏好…').fontSize('14fp').fontColor($r('app.color.timeline_text_secondary'))
        } else if (this.appearanceSaving) {
          Text('正在写入本机偏好…').fontSize('14fp').fontColor($r('app.color.timeline_text_secondary'))
        } else if (this.appearanceWarning.length > 0) {
          Text(this.appearanceWarning).fontSize('14fp').fontColor($r('app.color.timeline_text_primary'))
        } else {
          Text('更改后自动保存到本机。').fontSize('14fp').fontColor($r('app.color.timeline_text_secondary'))
        }
      }.width('100%').alignItems(HorizontalAlign.Start)
    }.width('100%').padding(16).alignItems(HorizontalAlign.Start)
      .backgroundColor($r('app.color.timeline_surface')).borderRadius(22)
      .border({ width: 1, color: $r('app.color.timeline_border') })
  }

  @Builder
  Account() {
    Column({ space: 14 }) {
      this.SectionTitle('账号')
      this.SettingNote('Threads 账号', '本机操作不会连接 Threads；使用真实账号请打开网页。')
      Button({ type: ButtonType.Capsule }) {
        Text(this.openingWeb ? '正在打开网页…' : '打开 Threads 网页')
          .fontSize('15fp').fontColor(onAccentColorResource(this.themeAccent)).textAlign(TextAlign.Center)
      }.id('settings-open-web-button').accessibilityText(this.openingWeb ? '正在打开网页' : '打开 Threads 网页')
        .width('100%').constraintSize({ minHeight: 48 }).padding({ left: 12, right: 12, top: 8, bottom: 8 })
        .backgroundColor(accentColorResource(this.themeAccent))
        .animation({
          duration: this.appearanceReady ? motionPresetOf(this.motionStyle).durationMs : 0,
          curve: Curve.EaseOut
        })
        .enabled(!this.openingWeb).onClick(() => { this.onWeb(); })
    }.width('100%').padding(16).alignItems(HorizontalAlign.Start)
      .backgroundColor($r('app.color.timeline_surface')).borderRadius(22)
      .border({ width: 1, color: $r('app.color.timeline_border') })
  }

  @Builder
  LocalData() {
    Column({ space: 14 }) {
      this.SectionTitle('本机数据')
      this.SettingNote('帖子、收藏和草稿', '本机帖子、收藏和已保存的草稿只留在这台设备，不会发布或同步到 Threads。')
      Divider().color($r('app.color.timeline_border'))
      this.SettingNote('本机资料与回复', '资料和添加的回复仅保存在这台设备，不会同步或发送到 Threads。')
      Divider().color($r('app.color.timeline_border'))
      this.SettingNote('已隐藏的示例', `已从首页和发现中隐藏 ${this.hiddenCount} 条，原有收藏和互动仍保留。`)
      if (this.hiddenCount > 0) {
        Button('恢复所有隐藏示例').id('settings-restore-hidden').buttonStyle(ButtonStyleMode.TEXTUAL)
          .constraintSize({ minHeight: 48 }).fontColor($r('app.color.timeline_text_primary'))
          .enabled(!this.libraryBusy).onClick(() => this.onRestoreHidden())
      }
    }.width('100%').padding(16).alignItems(HorizontalAlign.Start)
      .backgroundColor($r('app.color.timeline_surface')).borderRadius(22)
      .border({ width: 1, color: $r('app.color.timeline_border') })
  }

  build() {
    Scroll() {
      Column({ space: 16 }) {
        Button('返回', { type: ButtonType.Capsule })
          .id('settings-back-button')
          .constraintSize({ minHeight: 48 }).padding({ left: 14, right: 14, top: 8, bottom: 8 })
          .fontSize('15fp').backgroundColor($r('app.color.timeline_toolbar_button'))
          .fontColor($r('app.color.timeline_text_body')).onClick(() => { this.onClose(); })
        Text('设置').width('100%').fontSize('28fp').fontWeight(FontWeight.Bold)
          .fontColor($r('app.color.timeline_text_primary')).textAlign(TextAlign.Start)
        this.Appearance()
        this.Account()
        this.LocalData()
      }.width('100%').constraintSize({ maxWidth: 600 }).alignItems(HorizontalAlign.Start)
        .padding({ left: 16, right: 16, top: 16, bottom: 24 })
    }.id('settings-pane').width('100%').height('100%').align(Alignment.Top)
      .scrollBar(BarState.Auto).backgroundColor($r('app.color.timeline_background'))
  }
}
