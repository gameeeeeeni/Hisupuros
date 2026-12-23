/**
 * 同窓会名簿・当日受付システム（Google Apps Script）
 *
 * 仕組み: Webアプリ（受付画面）から入力 → Googleスプレッドシートで管理
 *         → Webアプリで確認。複数人の受付担当が同じシートを見るので、
 *         「来た」の記録が数秒で全員の画面に反映されます。
 *
 * 使い方:
 *   1. https://script.google.com/ で新しいプロジェクトを作り、このコードを貼る
 *   2. setup() を1回実行する（スプレッドシート「同窓会名簿」と合言葉が作られ、
 *      合言葉は実行ログに1回だけ表示されます。必ず控えてください）
 *   3. ウェブアプリとしてデプロイ（実行ユーザー: 自分 / アクセス: 全員）
 *   4. 発行されたURLを受付画面（dousoukai-uketsuke.html）の GAS_URL に入れる
 *
 * セキュリティ:
 *   - APIは合言葉必須です。合言葉はハッシュ化して Script Properties に保存し、
 *     平文はどこにも残しません。
 *   - スプレッドシート自体の共有範囲は幹事だけに絞ってください。
 *     「リンクを知っている全員」にすると名簿が丸見えになります。
 *   - 合言葉を変えたいときは resetPassphrase() を実行してください
 *     （新しい合言葉が実行ログに1回だけ表示されます）。
 */

var SHEET_NAME = '名簿';
var HEADERS = ['id', '名前', 'クラス', '出欠', '当日受付', '受付時刻',
               '会費', '支払い', 'メモ', '更新者', '更新日時'];
var ATTEND_VALUES = ['出席予定', '欠席', '未定'];
var ARRIVED_VALUES = ['来た', 'まだ'];
var PAID_VALUES = ['支払済', '未払い'];

// ---------- セットアップ ----------

/**
 * 初回セットアップ。スプレッドシート「同窓会名簿」を作り、ダミー数名と
 * 合言葉を用意します。2回目以降に実行しても名簿は消えません
 * （シートが既にあればそのまま使い、合言葉も既存のものを維持します）。
 */
function setup() {
  var props = PropertiesService.getScriptProperties();
  var ss = null;
  var ssId = props.getProperty('SPREADSHEET_ID');
  if (ssId) {
    try { ss = SpreadsheetApp.openById(ssId); } catch (e) { ss = null; }
  }
  if (!ss) {
    ss = SpreadsheetApp.create('同窓会名簿');
    props.setProperty('SPREADSHEET_ID', ss.getId());
  }

  var sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) {
    sheet = ss.getSheets()[0];
    sheet.setName(SHEET_NAME);
  }
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]);
    sheet.setFrozenRows(1);
    // ダミーデータ（実在の個人情報ではありません。本番では行を差し替えてください）
    var dummy = [
      ['ダミー 太郎', '3年1組', '出席予定', 'まだ', '', 5000, '支払済', '幹事'],
      ['ダミー 花子', '3年1組', '出席予定', 'まだ', '', 5000, '未払い', ''],
      ['サンプル 次郎', '3年2組', '未定', 'まだ', '', 5000, '未払い', '連絡待ち'],
      ['サンプル さくら', '3年2組', '欠席', 'まだ', '', 0, '未払い', '遠方のため'],
      ['テスト 三郎', '3年3組', '出席予定', 'まだ', '', 5000, '未払い', '当日払い希望']
    ];
    var now = nowString_();
    var rows = dummy.map(function (d) {
      return [Utilities.getUuid(), d[0], d[1], d[2], d[3], d[4], d[5], d[6], d[7], 'setup', now];
    });
    sheet.getRange(2, 1, rows.length, HEADERS.length).setValues(rows);
  }

  var passphraseNote;
  if (!props.getProperty('PASSPHRASE_HASH')) {
    var passphrase = generatePassphrase_();
    props.setProperty('PASSPHRASE_HASH', hash_(passphrase));
    passphraseNote = '合言葉（この表示は1回だけです。必ず控えてください）: ' + passphrase;
  } else {
    passphraseNote = '合言葉は既に設定済みです（変える場合は resetPassphrase() を実行）。';
  }

  Logger.log('スプレッドシート: ' + ss.getUrl());
  Logger.log(passphraseNote);
  Logger.log('次に「デプロイ」→「新しいデプロイ」→ ウェブアプリ'
    + '（実行ユーザー: 自分 / アクセスできるユーザー: 全員）で公開し、'
    + 'URLを受付画面の GAS_URL に入れてください。');
}

/** 合言葉を作り直します。新しい合言葉は実行ログに1回だけ表示されます。 */
function resetPassphrase() {
  var passphrase = generatePassphrase_();
  PropertiesService.getScriptProperties()
    .setProperty('PASSPHRASE_HASH', hash_(passphrase));
  Logger.log('新しい合言葉（この表示は1回だけです）: ' + passphrase);
  Logger.log('受付担当全員に新しい合言葉を伝え直してください。');
}

// ---------- Web API ----------

/**
 * GET: 一覧取得。?passphrase=... が必須。
 * 例: (ウェブアプリURL)?passphrase=xxxx
 */
function doGet(e) {
  var params = (e && e.parameter) || {};
  if (!checkPassphrase_(params.passphrase)) {
    return json_({ ok: false, error: '合言葉が違います。' });
  }
  // id自動補完の書き戻しが競合しないよう、一覧取得も直列化する
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    return json_({ ok: true, members: readMembers_() });
  } finally {
    lock.releaseLock();
  }
}

/**
 * POST: 更新系。Content-Type: text/plain で JSON 文字列を送る想定
 * （ブラウザのCORSプリフライトを避けるため）。
 * body: { passphrase, action, ... }
 *   action: "toggleArrived" {id, arrived, updatedBy}
 *           "update"        {id, fields:{attend,fee,paid,memo,name,klass}, updatedBy}
 *           "add"           {member:{name,klass,attend,fee,paid,memo}, updatedBy}
 *           "delete"        {id, updatedBy}
 * 応答は更新後の一覧を返します。
 */
function doPost(e) {
  var body;
  try {
    body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return json_({ ok: false, error: 'JSONとして読めませんでした。' });
  }
  if (!checkPassphrase_(body.passphrase)) {
    return json_({ ok: false, error: '合言葉が違います。' });
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(20000); // 同時書き込みを直列化する
  try {
    var sheet = getSheet_();
    var updatedBy = String(body.updatedBy || '').slice(0, 50) || '受付';
    if (body.action === 'toggleArrived') {
      var arrived = ARRIVED_VALUES.indexOf(body.arrived) >= 0 ? body.arrived : null;
      if (!arrived) return json_({ ok: false, error: '当日受付の値が不正です。' });
      var row = findRow_(sheet, body.id);
      if (!row) return json_({ ok: false, error: '対象が見つかりません。' });
      sheet.getRange(row, 5).setValue(arrived);                    // 当日受付
      sheet.getRange(row, 6).setValue(arrived === '来た' ? nowString_() : ''); // 受付時刻
      stamp_(sheet, row, updatedBy);
    } else if (body.action === 'update') {
      var row2 = findRow_(sheet, body.id);
      if (!row2) return json_({ ok: false, error: '対象が見つかりません。' });
      var f = body.fields || {};
      if (f.name !== undefined) sheet.getRange(row2, 2).setValue(String(f.name).slice(0, 100));
      if (f.klass !== undefined) sheet.getRange(row2, 3).setValue(String(f.klass).slice(0, 50));
      if (f.attend !== undefined && ATTEND_VALUES.indexOf(f.attend) >= 0) {
        sheet.getRange(row2, 4).setValue(f.attend);
      }
      if (f.fee !== undefined) {
        var fee = Number(f.fee);
        if (isFinite(fee) && fee >= 0) sheet.getRange(row2, 7).setValue(Math.round(fee));
      }
      if (f.paid !== undefined && PAID_VALUES.indexOf(f.paid) >= 0) {
        sheet.getRange(row2, 8).setValue(f.paid);
      }
      if (f.memo !== undefined) sheet.getRange(row2, 9).setValue(String(f.memo).slice(0, 200));
      stamp_(sheet, row2, updatedBy);
    } else if (body.action === 'add') {
      var m = body.member || {};
      var name = String(m.name || '').trim().slice(0, 100);
      if (!name) return json_({ ok: false, error: '名前が空です。' });
      sheet.appendRow([
        Utilities.getUuid(),
        name,
        String(m.klass || '').slice(0, 50),
        ATTEND_VALUES.indexOf(m.attend) >= 0 ? m.attend : '未定',
        'まだ',
        '',
        Math.max(0, Math.round(Number(m.fee) || 0)),
        PAID_VALUES.indexOf(m.paid) >= 0 ? m.paid : '未払い',
        String(m.memo || '').slice(0, 200),
        updatedBy,
        nowString_()
      ]);
    } else if (body.action === 'delete') {
      var row3 = findRow_(sheet, body.id);
      if (!row3) return json_({ ok: false, error: '対象が見つかりません。' });
      sheet.deleteRow(row3);
    } else {
      return json_({ ok: false, error: '不明な action です。' });
    }
    return json_({ ok: true, members: readMembers_() });
  } catch (err) {
    return json_({ ok: false, error: 'サーバー側でエラー: ' + err.message });
  } finally {
    lock.releaseLock();
  }
}

// ---------- 内部処理 ----------

function getSheet_() {
  var props = PropertiesService.getScriptProperties();
  var ssId = props.getProperty('SPREADSHEET_ID');
  if (!ssId) throw new Error('setup() が未実行です。先に setup() を実行してください。');
  var sheet = SpreadsheetApp.openById(ssId).getSheetByName(SHEET_NAME);
  if (!sheet) throw new Error('シート「' + SHEET_NAME + '」が見つかりません。');
  return sheet;
}

function readMembers_() {
  var sheet = getSheet_();
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];
  var values = sheet.getRange(2, 1, lastRow - 1, HEADERS.length).getValues();
  // シートに直接貼った行の自動補完:
  // 名前があるのにidが空欄ならUUIDを生成してA列に書き戻す。
  // 出欠・当日受付・支払いの空欄にも既定値を入れて書き戻す。
  // 既に入っている値は変えない。
  values.forEach(function (r, i) {
    var row = i + 2;
    if (!String(r[1] || '').trim()) return; // 名前がない行は触らない
    if (!String(r[0] || '').trim()) {
      r[0] = Utilities.getUuid();
      sheet.getRange(row, 1).setValue(r[0]);   // id
    }
    if (!String(r[3] || '').trim()) {
      r[3] = '未定';
      sheet.getRange(row, 4).setValue(r[3]);   // 出欠
    }
    if (!String(r[4] || '').trim()) {
      r[4] = 'まだ';
      sheet.getRange(row, 5).setValue(r[4]);   // 当日受付
    }
    if (!String(r[7] || '').trim()) {
      r[7] = '未払い';
      sheet.getRange(row, 8).setValue(r[7]);   // 支払い
    }
  });
  var members = [];
  values.forEach(function (r) {
    if (!r[0] && !r[1]) return; // 空行は飛ばす
    members.push({
      id: String(r[0]),
      name: String(r[1] || ''),
      klass: String(r[2] || ''),
      attend: String(r[3] || '未定'),
      arrived: String(r[4] || 'まだ'),
      arrivedAt: formatCell_(r[5]),
      fee: Number(r[6]) || 0,
      paid: String(r[7] || '未払い'),
      memo: String(r[8] || ''),
      updatedBy: String(r[9] || ''),
      updatedAt: formatCell_(r[10])
    });
  });
  return members;
}

function findRow_(sheet, id) {
  if (!id) return 0;
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return 0;
  var ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
  for (var i = 0; i < ids.length; i++) {
    if (String(ids[i][0]) === String(id)) return i + 2;
  }
  return 0;
}

function stamp_(sheet, row, updatedBy) {
  sheet.getRange(row, 10).setValue(updatedBy);
  sheet.getRange(row, 11).setValue(nowString_());
}

function nowString_() {
  return Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd HH:mm:ss');
}

function formatCell_(v) {
  if (v instanceof Date) {
    return Utilities.formatDate(v, 'Asia/Tokyo', 'yyyy-MM-dd HH:mm:ss');
  }
  return String(v || '');
}

function json_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

// ---------- 合言葉 ----------

function generatePassphrase_() {
  // 読み間違いしやすい文字（0/O, 1/l/I）を除いた12文字
  var chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789';
  var out = '';
  for (var i = 0; i < 12; i++) {
    out += chars.charAt(Math.floor(Math.random() * chars.length));
    if (i === 3 || i === 7) out += '-';
  }
  return out;
}

function hash_(text) {
  var bytes = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256, String(text), Utilities.Charset.UTF_8);
  return bytes.map(function (b) {
    var v = b < 0 ? b + 256 : b;
    return ('0' + v.toString(16)).slice(-2);
  }).join('');
}

function checkPassphrase_(input) {
  var stored = PropertiesService.getScriptProperties().getProperty('PASSPHRASE_HASH');
  if (!stored || !input) return false;
  return hash_(String(input).trim()) === stored;
}
