import { LengthMetrics } from '@kit.ArkUI';
import { AccentPalette, MotionPreset, MotionStyle, ThemeAccent, ThemeMode, ThemeModeOption,
  ACCENT_PALETTES, MOTION_PRESETS, THEME_MODE_OPTIONS, accentColorResource, accentPaletteOf,
  motionPresetOf, onAccentColorResource } from '../model/AppearanceConfig';

@Component
export struct AppearanceSheet {
  @Prop themeMode: ThemeMode = 'system';
  @Prop themeAccent: ThemeAccent = 'ink';
  @Prop motionStyle: MotionStyle = 'fluid';
  @Prop saving: boolean = false;
  onThemeModeChange: (mode: ThemeMode) => void = (_mode: ThemeMode): void => {};
  onThemeAccentChange: (accent: ThemeAccent) => void = (_accent: ThemeAccent): void => {};
  onMotionStyleChange: (style: MotionStyle) => void = (_style: MotionStyle): void => {};
  onOpenFullSettings: () => void = (): void => {};
  onClose: () => void = (): void => {};

  @Builder
  ThemeModeChoice(item: ThemeModeOption) {
    Button() {
      Text(item.label).fontSize('14fp').fontColor(this.themeMode === item.id ?
        onAccentColorResource(this.themeAccent) : $r('app.color.timeline_text_primary'))
    }.id('sheet-theme-mode-' + item.id).buttonStyle(ButtonStyleMode.TEXTUAL)
      .constraintSize({ minHeight: 48 }).padding({ left: 14, right: 14, top: 8, bottom: 8 })
      .backgroundColor(this.themeMode === item.id ? accentColorResource(this.themeAccent) :
        $r('app.color.timeline_surface_muted'))
      .animation({ duration: motionPresetOf(this.motionStyle).durationMs, curve: Curve.EaseOut })
      .enabled(!this.saving).onClick((): void => { this.onThemeModeChange(item.id); })
  }

  @Builder
  AccentChoice(item: AccentPalette) {
    Button() {
      Row({ space: 12 }) {
        Circle().width(20).height(20).fill(accentColorResource(item.id))
        Column({ space: 3 }) {
          Text(item.label).width('100%').fontSize('15fp').fontWeight(FontWeight.Medium)
            .fontColor($r('app.color.timeline_text_primary'))
          Text(item.description).width('100%').fontSize('13fp').wordBreak(WordBreak.BREAK_WORD)
            .fontColor($r('app.color.timeline_text_secondary'))
        }.layoutWeight(1).alignItems(HorizontalAlign.Start)
        if (this.themeAccent === item.id) {
          Text('已选').fontSize('12fp').fontWeight(FontWeight.Medium)
            .fontColor(accentColorResource(this.themeAccent))
        }
      }.width('100%')
    }.id('sheet-accent-' + item.id).width('100%').buttonStyle(ButtonStyleMode.TEXTUAL)
      .constraintSize({ minHeight: 64 }).padding({ left: 14, right: 14, top: 10, bottom: 10 })
      .backgroundColor($r('app.color.timeline_surface_muted'))
      .border({ width: this.themeAccent === item.id ? 2 : 1,
        color: this.themeAccent === item.id ? accentColorResource(this.themeAccent) : $r('app.color.timeline_border') })
      .borderRadius(14).enabled(!this.saving)
      .animation({ duration: motionPresetOf(this.motionStyle).durationMs, curve: Curve.EaseOut })
      .onClick((): void => { this.onThemeAccentChange(item.id); })
  }

  @Builder
  MotionChoice(item: MotionPreset) {
    Button() {
      Column({ space: 4 }) {
        Row() {
          Text(item.label).fontSize('15fp').fontWeight(FontWeight.Medium)
            .fontColor($r('app.color.timeline_text_primary'))
          Blank().layoutWeight(1)
          Text(item.durationMs + 'ms').fontSize('12fp')
            .fontColor($r('app.color.timeline_text_secondary'))
        }.width('100%')
        Text(item.description).width('100%').fontSize('13fp').wordBreak(WordBreak.BREAK_WORD)
          .fontColor($r('app.color.timeline_text_secondary'))
      }.width('100%').alignItems(HorizontalAlign.Start)
    }.id('sheet-motion-' + item.id).width('100%').buttonStyle(ButtonStyleMode.TEXTUAL)
      .constraintSize({ minHeight: 64 }).padding({ left: 14, right: 14, top: 10, bottom: 10 })
      .backgroundColor(this.motionStyle === item.id ? $r('app.color.timeline_surface') :
        $r('app.color.timeline_surface_muted'))
      .border({ width: this.motionStyle === item.id ? 2 : 1,
        color: this.motionStyle === item.id ? accentColorResource(this.themeAccent) : $r('app.color.timeline_border') })
      .borderRadius(14).enabled(!this.saving)
      .animation({ duration: motionPresetOf(this.motionStyle).durationMs, curve: Curve.EaseOut })
      .onClick((): void => { this.onMotionStyleChange(item.id); })
  }

  @Builder
  SectionHeading(label: string) {
    Text(label).width('100%').fontSize('16fp').fontWeight(FontWeight.Bold)
      .fontColor($r('app.color.timeline_text_primary'))
  }

  build() {
    Scroll() {
      Column({ space: 20 }) {
        Row({ space: 12 }) {
          Column({ space: 4 }) {
            Text('外观与动效').width('100%').fontSize('22fp').fontWeight(FontWeight.Bold)
              .fontColor($r('app.color.timeline_text_primary'))
            Text(accentPaletteOf(this.themeAccent).label + ' · ' + motionPresetOf(this.motionStyle).label + ' ' +
              motionPresetOf(this.motionStyle).durationMs + 'ms')
              .width('100%').fontSize('14fp').fontColor($r('app.color.timeline_text_secondary'))
          }.layoutWeight(1).alignItems(HorizontalAlign.Start)
          Button('完成').id('sheet-close').buttonStyle(ButtonStyleMode.TEXTUAL)
            .constraintSize({ minHeight: 48 }).fontColor($r('app.color.timeline_text_secondary'))
            .onClick((): void => { this.onClose(); })
        }.width('100%').alignItems(VerticalAlign.Center)

        Column({ space: 10 }) {
          this.SectionHeading('外观模式')
          Flex({ wrap: FlexWrap.Wrap, space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(8) } }) {
            ForEach(THEME_MODE_OPTIONS, (item: ThemeModeOption): void => {
              this.ThemeModeChoice(item)
            }, (item: ThemeModeOption): string => item.id)
          }.width('100%')
        }.width('100%').alignItems(HorizontalAlign.Start)

        Column({ space: 10 }) {
          this.SectionHeading('主题配色')
          ForEach(ACCENT_PALETTES, (item: AccentPalette): void => {
            this.AccentChoice(item)
          }, (item: AccentPalette): string => item.id)
        }.width('100%').alignItems(HorizontalAlign.Start)

        Column({ space: 10 }) {
          this.SectionHeading('动效节奏')
          ForEach(MOTION_PRESETS, (item: MotionPreset): void => {
            this.MotionChoice(item)
          }, (item: MotionPreset): string => item.id)
        }.width('100%').alignItems(HorizontalAlign.Start)

        Button('打开完整设置').id('sheet-open-settings').width('100%')
          .buttonStyle(ButtonStyleMode.TEXTUAL).constraintSize({ minHeight: 48 })
          .backgroundColor($r('app.color.timeline_surface_muted'))
          .fontColor($r('app.color.timeline_text_primary')).enabled(!this.saving)
          .onClick((): void => { this.onOpenFullSettings(); })
      }.width('100%').alignItems(HorizontalAlign.Start)
        .padding({ left: 20, right: 20, top: 8, bottom: 28 })
    }.width('100%').height('100%').scrollBar(BarState.Auto)
  }
}
