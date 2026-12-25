/**
 * 技師の相談コミュニティの事前登録フォームと、回答を貯めるスプレッドシートを作る（Google Apps Script）。
 *
 * 使い方:
 *   1. https://script.google.com/ で新しいプロジェクトを作り、このファイルの中身を貼り付ける
 *   2. createCommunityForm を実行し、権限の確認で許可する（自分の Google アカウントの中に作られる）
 *   3. 実行ログに出る「回答用URL」を assets/site.js の communityFormUrl に入れる
 *   4. 回答用URLをシークレットウィンドウで開き、ログインなしで回答できることを確かめる
 *
 * 実行するたびに新しいフォームができるので、実行は1回だけ。
 * スプレッドシートはメールアドレスを含む。共有設定は「制限付き」のままにする。
 * 項目や使いみちを変えたら、/privacy/ の「相談コミュニティの事前登録」も同じ内容に直す。
 */
function createCommunityForm() {
  var form = FormApp.create('放射線技師の相談コミュニティ 事前登録');
  form.setDescription(
    '一人職場や小規模施設の放射線技師が、ほかの施設の技師に相談できるコミュニティを準備しています。' +
    '始めるときに、登録したメールアドレスへお知らせします。\n\n' +
    '・必須はご用件とメールアドレスだけです。ほかの質問は任意です。\n' +
    '・患者さんの情報・院内の資料・施設名は書かないでください。\n' +
    '・個人情報の取扱い: https://rt-ai-lab.com/privacy/#community'
  );

  form.addMultipleChoiceItem()
    .setTitle('ご用件')
    .setChoiceValues(['新しく登録する', '登録を取り消す'])
    .setRequired(true);

  form.addTextItem()
    .setTitle('メールアドレス')
    .setHelpText('取り消しの場合は、登録したメールアドレスを書いてください。')
    .setValidation(FormApp.createTextValidation()
      .setHelpText('メールアドレスの形で入力してください。')
      .requireTextIsEmail()
      .build())
    .setRequired(true);

  form.addMultipleChoiceItem()
    .setTitle('職種')
    .setChoiceValues(['診療放射線技師', '学生', '養成校の教員'])
    .showOtherOption(true);

  form.addMultipleChoiceItem()
    .setTitle('施設の技師の人数')
    .setChoiceValues(['1人', '2〜3人', '4〜10人', '11人以上', '施設に勤務していない']);

  form.addCheckboxItem()
    .setTitle('主なモダリティ（いくつでも）')
    .setChoiceValues(['一般撮影', 'CT', 'MRI', '血管撮影・IVR', 'マンモグラフィ', '透視', '核医学', '放射線治療', '超音波'])
    .showOtherOption(true);

  form.addParagraphTextItem()
    .setTitle('相談したいこと')
    .setHelpText('例: 撮影条件の決め方、装置の更新、一人での当直。患者さんの情報・院内の資料・施設名は書かないでください。');

  form.addMultipleChoiceItem()
    .setTitle('相談に答える側としても参加してみたいですか？')
    .setChoiceValues(['参加してみたい', '内容によっては参加したい', '相談だけしたい']);

  form.setConfirmationMessage('受け付けました。ありがとうございます。');
  form.setCollectEmail(false);  // Google アカウントのメールアドレスは集めない（上の質問で聞く）
  form.setPublished(true);      // 新しいフォームが非公開で作られる場合に備える

  var sheet = SpreadsheetApp.create('相談コミュニティ 事前登録（回答）');
  form.setDestination(FormApp.DestinationType.SPREADSHEET, sheet.getId());

  Logger.log('回答用URL（site.js に入れる）: ' + form.getPublishedUrl());
  Logger.log('編集用URL（公開しない）: ' + form.getEditUrl());
  Logger.log('回答一覧（公開しない）: ' + sheet.getUrl());
}
