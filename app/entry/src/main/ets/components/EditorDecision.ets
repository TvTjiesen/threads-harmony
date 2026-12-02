@Component
export struct EditorDecision {
  onContinue: () => void = (): void => {};
  onDiscard: () => void = (): void => {};

  build() {
    Column({ space: 8 }) {
      Text('放弃未保存的修改？').fontSize(17).fontWeight(FontWeight.Bold)
        .fontColor($r('app.color.timeline_text_primary'))
      Button('继续编辑').constraintSize({ minHeight: 48 })
        .backgroundColor($r('app.color.timeline_action')).fontColor($r('app.color.timeline_on_action'))
        .onClick(() => this.onContinue())
      Button('放弃修改并返回').constraintSize({ minHeight: 48 }).buttonStyle(ButtonStyleMode.TEXTUAL)
        .fontColor($r('app.color.timeline_text_body')).onClick(() => this.onDiscard())
    }.width('100%').alignItems(HorizontalAlign.Start).padding(20)
  }
}
