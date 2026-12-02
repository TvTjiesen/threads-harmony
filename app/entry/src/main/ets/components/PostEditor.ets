import { EditorDecision } from './EditorDecision';

@Component
export struct PostEditor {
  @Prop body: string = '';
  @Prop bodyLimit: number = 500;
  @Prop busy: boolean = false;
  @Prop canSave: boolean = false;
  @Prop message: string = '';
  @Prop confirmLeave: boolean = false;
  onBack: () => void = (): void => {};
  onBodyChange: (value: string) => void = (_value: string): void => {};
  onSave: () => void = (): void => {};
  onContinue: () => void = (): void => {};
  onDiscard: () => void = (): void => {};

  build() {
    Scroll() {
      Column({ space: 14 }) {
        Button('返回').buttonStyle(ButtonStyleMode.TEXTUAL).constraintSize({ minHeight: 48 })
          .fontColor($r('app.color.timeline_text_body')).onClick(() => this.onBack())
        Text('编辑本机帖子').fontSize(26).fontWeight(FontWeight.Bold).fontColor($r('app.color.timeline_text_primary'))
        Text('只修改首段正文；后续段落、附件、讨论和互动会保留。')
          .fontSize(14).fontColor($r('app.color.timeline_text_secondary'))
        if (this.confirmLeave) {
          EditorDecision({
            onContinue: () => this.onContinue(),
            onDiscard: () => this.onDiscard()
          })
        } else {
          TextArea({ text: this.body, placeholder: '帖子正文' }).id('post-editor-input')
            .width('100%').constraintSize({ minHeight: 140, maxHeight: 260 }).maxLength(this.bodyLimit)
            .fontSize(16).fontColor($r('app.color.timeline_text_body'))
            .backgroundColor($r('app.color.timeline_surface_muted')).enabled(!this.busy)
            .onChange((value: string) => this.onBodyChange(value))
          Text(this.body.length + ' / ' + this.bodyLimit).fontSize(13)
            .fontColor($r('app.color.timeline_text_secondary'))
          Button('保存修改').id('post-editor-save').width('100%').constraintSize({ minHeight: 48 })
            .backgroundColor($r('app.color.timeline_action')).fontColor($r('app.color.timeline_on_action'))
            .enabled(!this.busy && this.canSave).onClick(() => this.onSave())
          if (this.message) {
            Text(this.message).fontSize(14).fontColor($r('app.color.timeline_text_secondary'))
          }
        }
      }.width('100%').constraintSize({ maxWidth: 640 }).alignItems(HorizontalAlign.Start).padding(18)
    }.width('100%').height('100%').align(Alignment.Top).scrollBar(BarState.Auto)
  }
}
