<p align="center">
  <img src="../../src/renderer/assets/branchloom-mark.svg" width="60" alt="">
</p>
<h1 align="center">Branchloom</h1>
<p align="center"><strong>Windows 向けの AI コーディングエージェント連携と共同プロジェクト計画ワークスペース。</strong></p>
<p align="center">
  <a href="https://github.com/mschr703/branchloom/releases/latest"><strong>Windows 版をダウンロード</strong></a> &nbsp;·&nbsp;
  <a href="https://gitbranchloom.com/ja/">公式サイト</a> &nbsp;·&nbsp;
  <a href="https://discord.gg/cFXXkQjUV6">Discord</a> &nbsp;·&nbsp;
  <a href="https://gitbranchloom.com/ja/demo/">対話型デモ</a> &nbsp;·&nbsp;
  <a href="#start">クイックスタート</a> &nbsp;·&nbsp;
  <a href="#features">機能一覧</a> &nbsp;·&nbsp;
  <a href="#source">ソースからビルド</a>
</p>
<p align="center">
  <a href="../../README.md">English</a> · <a href="de.md">Deutsch</a> · <a href="fr.md">Français</a> · <a href="zh-CN.md">简体中文</a> · <a href="ru.md">Русский</a> · <a href="es.md">Español</a> · <a href="pt-BR.md">Português (Brasil)</a> · <strong>日本語</strong>
</p>

ホワイトボードに機能の案を描き、タスクに分けます。たとえば、一方のタスクを Codex CLI に、もう一方を Claude Code に任せ、それぞれ別の Git worktree で並行して作業できます。取り込む前に各タスクの差分を確認しましょう。ローカルフォルダーで一人で作業することも、同じボードにメンバーを招待することもできます（プレビュー）。計画だけなら AI サービスのアカウントは不要です。

[![タスクを Planning 列に移動し、Branchloom のテーブル表示で同じタスクを名前で検索する様子](../assets/atlas-tasks.gif)](https://gitbranchloom.com/ja/demo/)

*動画は Windows 版 Branchloom の操作画面です。登山ルートガイド「Atlas」をサンプルプロジェクトとして使っています。タスクとエージェントのプロファイルは架空のものです。[ボードを見る](../assets/atlas-board.png) · [表を見る](../assets/atlas-table.png)*

[ブラウザで Branchloom のデモを試す](https://gitbranchloom.com/ja/demo/) · [ドキュメントを検索](https://gitbranchloom.com/ja/docs/)<br>
サンプルデータを使ったシミュレーションです。エージェントは実行されません。

<a id="start"></a>
## 最初のタスクを作成する

1. **プロジェクトを開く。** [Windows 版の最新リリース](https://github.com/mschr703/branchloom/releases/latest)からインストーラー `Branchloom-Setup-<version>.exe` をダウンロードします。コードが入ったフォルダーを開いてください。作業環境を分けて並行作業を行う場合は、最初のコミットが済んだ Git リポジトリを選びます。
2. **ボードを試す。** 英語表示の場合は **New task** を選び、「テストの実行方法を文書化する」と入力して Enter キーを押します。**Table** に切り替えると、同じカードに次の作業、期日、優先度を設定できます。
3. **エージェントを設定する。** CLI を別途インストールし、利用するサービスにサインインします。アカウントは各サービスの提供元が管理し、料金と利用上限も提供元が定めます。**Agents** で[エージェント診断](../AGENT_DIAGNOSTICS.md)を使って設定を確認し、このタスクに使うプロファイルを選びます。Branchloom は Codex CLI、Claude Code、Gemini CLI、Antigravity CLI（プレビュー）のほか、独自のコマンドにも対応しています。
4. **作業場所を選ぶ。** 既定ではプロジェクトフォルダーが使われます。作業用のチェックアウトを分けるには、開始前に専用の [Git worktree](../WORKTREES.md) を有効にします。統合する前に[変更内容](../DIFF_REVIEW.md)とテスト結果を確認しましょう。

現在、インストーラーにはデジタル署名がありません。インストール版のアプリは、更新を適用する前に確認を求めます。ポータブル版とソースから実行する場合は、手動で更新してください。動画は現在のソースで撮影したため、配布中のインストーラーよりも新しい機能が映っていることがあります。

**アプリの表示言語** · 設定（Settings）でドイツ語、英語、フランス語、簡体字中国語、ロシア語の 5 言語から選べます。翻訳の進み具合は画面ごとに異なり、一部の操作項目はドイツ語のままです。上部の言語一覧は README の 8 言語版への案内です。日本語を含む残りの 3 言語は README のみに対応しています。

## 実装を決める前に機能をスケッチする

登山ルートガイドにオフライン地図を追加するとします。登山ルートを保存し、圏外に出てから再び地図を開くまでに何が起きるかをホワイトボードに描いてみましょう。各ステップを線でつなぎ、メモを書き込み、計画とコードを照らし合わせます。どの内容をボードに取り込むか決めるまで、スケッチは下書きのままです。

![ホワイトボードのツールを試し、ルートを拡大して表示テーマを切り替える様子](../assets/atlas-canvas.gif)

[静止画を開く](../assets/atlas-whiteboard.png) · [ホワイトボードガイド](../WHITEBOARD.md) · [ワークフローの計画](../WORKFLOW_PLANNING.md)

## チームで作業を分担する（プレビュー）

一方のエージェントが地図データを準備する間に、もう一方がオフライン用の画面を作れます。受け渡しの手順を決め、画面を担当するエージェントにデータ形式について質問させてから、双方の成果を一緒に確認します。

- **プロジェクトを共有する。** 招待コードでホスト型のプロジェクトに参加できます。自分の PC でホストする場合は、[Tailscale で端末を接続し](../TEAM_TAILNET_PREVIEW.md)、ホスト側で Branchloom を開いたままにします。メンバーには共有されたプロジェクトだけが表示されます。
- アイデア画面で Trello ボードを読み込み、カードを選んでタイトルと説明を確認します。マネージャーに計画案を依頼し、内容を確認してからタスクをカンバンに追加できます。
- **一緒に計画を立てる。** 誰が作業中かを確認し、カードについて話し合い、変更案をオーナーやプロジェクト管理者に提出して承認を求めます。共有ボード、会話、下書きはプロジェクトに保存されます。
- **作業に適した端末で実行する。** 各メンバーは自分のチェックアウトと CLI を使えます。エージェントを起動する権限と、その出力を共有する権限は別々です。
- **結果を確認する。** ファイルやリビジョンを比較し、共有プレビューがある場合はそちらも確認します。データの項目が一致するだけでは、完成したアプリが正常に動くかどうかは判断できません。

Branchloom Cloud はベータ版です。Premium の申し込みは近日開始予定です。[Discord](https://discord.gg/cFXXkQjUV6) で最新情報をお知らせし、無料の Cloud テストコードも不定期に配布します。

[チーム用ワークスペース](../TEAM_SYNC.md) · [エージェント間の引き継ぎ](../TEAM_MEMBER_HANDOFF.md) · [チームレビュー](../TEAM_REVIEW.md)

## 判断の理由を残す

現地で取ったメモをオフライン地図や関連する Git コミットに結び付けます。次のタスクで経緯を知りたくなったら、そのリンクをたどれます。グラフには保存したメモ同士のつながりが表示されます。

![ダークテーマで関連するメモをたどり、グラフを隣接するメモに絞り込む様子](../assets/atlas-notes.gif)

[静止画を開く](../assets/atlas-memory.png) · [メモリ機能のガイド](../MEMORY.md) · [プロジェクトの会話](../PROJECT_CHAT.md)

<a id="features"></a>
## ほかにできること

| やりたいこと | 使える機能 |
| --- | --- |
| 要望を集める | [アイデア](../IDEAS.md)、[選択した Trello 項目の取り込み](../IMPORT.md)、添付ファイル、任意の[音声入力](../VOICE.md)。 |
| リリース計画を立てる | [カレンダー](../CALENDAR.md)、マイルストーン、ラベル、優先度、タスクの分割、依存関係、[一括更新](../BULK_BOARD.md)。 |
| 独立した変更を並行して進める | [並列実行](../PARALLEL_RUNS.md)、カードごとの開発環境、プロジェクト用ターミナル、[競合チェック](../CONFLICT_RADAR.md)。 |
| 繰り返す手順を自動化する | [ワークフローのステップ](../WORKFLOW_STEPS.md)、必要に応じて使える時間制限付き[キュー](../QUEUE.md)、明示的な承認ステップ。 |
| 作業が止まったエージェントに回答する | [判断待ちの受信トレイ](../DECISION_INBOX.md)、関連付けられた質問、[タスクの改訂](../TASK_REVISIONS.md)、対応するセッションの再開。 |
| 画面をレビューする | [ワイヤーフレーム](../CARD_WIREFRAME.md)、[ローカル Web プレビュー](../BROWSER.md)、記録したスクリーンショット、短い[不具合のリプレイ](../BUG_REPLAY.md)。 |
| 変更の経緯をたどる | [アクティビティ](../ACTIVITY.md)、保存した[セッションの記録](../SESSION_EVIDENCE.md)、Git 履歴、[統合キュー](../INTEGRATION_QUEUE.md)。 |
| スマートフォンから確認する | 別途提供される読み取り専用の [iPhone 連携アプリのプレビュー版](../MOBILE_IOS.md)（社内 TestFlight プレビュー、エージェント実行やカード編集は不可）で、アクセスを許可されたチーム情報を確認できます。 |

## データの保存先と実行権限

ローカルプロジェクトのメタデータは SQLite に保存されます。エージェントは、実行端末の CLI 権限とサービス提供元のアカウントを使います。共有プロジェクトのデータはコーディネーターに送られます。エージェントのブラウザーアクセスは初期状態では無効で、利用には承認済みのローカルアドレスが必要です。[安全に一時停止](../PROJECT_PAUSE.md)すると、安全を確認できる区切りで新しい作業の開始を止めます。実行中のプロセスを止める場合は、該当するセッションを別途確認してください。

<a id="source"></a>
## ソースから実行する

Windows 11、Node.js 24.15+、Git を使います。環境に合うビルド済みバイナリがない場合、ネイティブ依存関係のビルドに Visual Studio C++ Build Tools が必要になることがあります。

```powershell
git clone https://github.com/mschr703/branchloom.git
Set-Location branchloom
npm ci
npm run doctor
npm run dev
```

開発用コマンドを実行すると、`127.0.0.1:5181` で Vite が起動し、Electron が開きます。停止するには **Ctrl+C** を押します。本番用にビルドするには `npm run build` を実行し、続いて `npm start` を実行してください。[エージェント診断](../AGENT_DIAGNOSTICS.md)でインストール済みツールの場所を確認できます。サインインとサービス提供元の利用クレジットは別途管理します。

[アーキテクチャ](../ARCHITECTURE.md) · [リポジトリの構成](../REPO_MAP.md) · [コントリビューション](../../CONTRIBUTING.md) · [リリースガイド](../RELEASE.md)

Branchloom をフォロー中、または Windows で試していますか？リリースを追うにはリポジトリにスターを付けてください。ワークフローへの意見や不具合の報告は [Issue](https://github.com/mschr703/branchloom/issues) までお寄せください。

## ライセンス

現在のソースには [PolyForm Noncommercial 1.0.0](../../LICENSE) が適用されます。商用利用には別途書面による許諾が必要です。以前に MIT ライセンスで公開されたバージョンには、当時の条件が引き続き適用されます。[ライセンスの詳細](../COMMERCIAL_LICENSING.md)
