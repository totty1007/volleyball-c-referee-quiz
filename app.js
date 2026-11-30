/* ============================================================
   C級審判 合格ノック — app.js
   バニラJS単一ファイル。ビルド不要、GitHub Pagesでそのまま公開可能。
   ============================================================ */

(function () {
  "use strict";

  const APP = document.getElementById("app");
  const STORAGE_STATS = "vcRef_stats_v1";      // カテゴリ別 正解/回答数
  const STORAGE_WRONG = "vcRef_wrong_v1";      // これまで間違えた問題ID
  const STORAGE_SIGNAL_BEST = "vcRef_signal_best_v1"; // シグナル認識の自己ベスト
  const STORAGE_FOUL_BEST = "vcRef_foul_best_v1";     // 反則クイズの自己ベスト
  const STORAGE_EXAM_BEST = "vcRef_exam06_best_v1";   // 模擬審査会の自己ベスト(点数)
  const EXAM_SIZE = 25;
  const EXAM_TIME_SEC = 20 * 60; // 20分
  const PRACTICE_LETTERS = ["A", "B", "C", "D", "E"];
  const SIGNAL_CHOICE_COUNT = 4;
  const FOUL_CHOICE_COUNT = 4;

  let DATA = null;          // questions.json の内容
  let CAT_MAP = {};         // id -> name
  let SIGNALS = null;       // signals.json の内容(取得できない場合はnullのまま)
  let SIGNAL_LEGEND = [];   // 図の読み方の凡例(signals.json の legend)
  let FOULS = null;         // fouls.json の内容(取得できない場合はnullのまま)
  let EXAM = null;          // exam.json の内容(模擬審査会。取得できない場合はnullのまま)
  let EXAM_FIGURES = null;  // exam_figures.json の figures(コート図・ローテーション図)
  let FLOW = null;          // flow.json の内容(試合の流れ。取得できない場合はnullのまま)
  let FACILITY = null;      // facility.json の内容(施設・用具の解説。取得できない場合はnullのまま)
  const STORAGE_HOME_TAB = "vcRef_home_tab_v1"; // ホームのタブ(実践/試験)の最後の選択
  const STORAGE_FLOW_SETTINGS = "vcRef_flow_settings_v1"; // 試合の流れの大会設定(現在値+保存した大会)

  let state = {
    screen: "loading",
    mode: null,             // 'practice' | 'exam' | 'review'
    selectedCats: new Set(),
    queue: [],
    index: 0,
    answers: [],            // {id, correct, chosenIndex}
    timerId: null,
    remainingSec: 0,
  };

  // シグナル認識モード専用の状態(通常のクイズとはデータ形状が違うため分離する)
  let sigState = {
    queue: [],       // [{signal, direction, choices:[...], correctIndex}]
    index: 0,
    correctCount: 0,
    mistakes: [],    // signal のリスト
  };

  // 反則クイズ(反則一覧から自動生成)専用の状態
  let foulState = {
    queue: [],       // [{foul, direction, choiceFouls:[...], correctIndex}]
    index: 0,
    correctCount: 0,
    mistakes: [],    // foul のリスト
  };

  // ---------------- ユーティリティ ----------------
  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function loadStats() {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_STATS)) || {};
    } catch (e) {
      return {};
    }
  }
  function saveStats(stats) {
    // プライベートブラウジングや容量超過時に setItem が例外を投げることがある。
    // ここで失敗しても、次の問題への遷移など他の処理は止めない(記録だけ諦める)。
    try {
      localStorage.setItem(STORAGE_STATS, JSON.stringify(stats));
    } catch (e) {
      /* 保存できなくても学習の続行は優先する */
    }
  }
  function loadWrong() {
    try {
      return new Set(JSON.parse(localStorage.getItem(STORAGE_WRONG)) || []);
    } catch (e) {
      return new Set();
    }
  }
  function saveWrong(set) {
    try {
      localStorage.setItem(STORAGE_WRONG, JSON.stringify(Array.from(set)));
    } catch (e) {
      /* 保存できなくても学習の続行は優先する */
    }
  }
  function recordAnswer(question, correct) {
    const stats = loadStats();
    if (!stats[question.category]) stats[question.category] = { correct: 0, total: 0 };
    stats[question.category].total += 1;
    if (correct) stats[question.category].correct += 1;
    saveStats(stats);

    const wrong = loadWrong();
    if (correct) {
      wrong.delete(question.id);
    } else {
      wrong.add(question.id);
    }
    saveWrong(wrong);
  }
  function loadSignalBest() {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_SIGNAL_BEST)) || null;
    } catch (e) {
      return null;
    }
  }
  function saveSignalBest(correctCount, total) {
    try {
      const prev = loadSignalBest();
      if (!prev || correctCount > prev.correct || (correctCount === prev.correct && total > prev.total)) {
        localStorage.setItem(STORAGE_SIGNAL_BEST, JSON.stringify({ correct: correctCount, total: total }));
      }
    } catch (e) {
      /* 保存できなくても結果表示は優先する */
    }
  }
  // 模擬審査会は点数(100点満点)で自己ベストを持つ。項目数ではなく点数で
  // 比べるのは、問5だけ配点が違うため。
  function loadExamBest() {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_EXAM_BEST)) || null;
    } catch (e) {
      return null;
    }
  }

  function saveExamBest(score, total) {
    try {
      const prev = loadExamBest();
      if (!prev || score > prev.score) {
        localStorage.setItem(STORAGE_EXAM_BEST, JSON.stringify({ score: score, total: total }));
      }
    } catch (e) { /* localStorageが使えない環境では記録しないだけ */ }
  }

  function loadFoulBest() {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_FOUL_BEST)) || null;
    } catch (e) {
      return null;
    }
  }
  function saveFoulBest(correctCount, total) {
    try {
      const prev = loadFoulBest();
      if (!prev || correctCount > prev.correct || (correctCount === prev.correct && total > prev.total)) {
        localStorage.setItem(STORAGE_FOUL_BEST, JSON.stringify({ correct: correctCount, total: total }));
      }
    } catch (e) {
      /* 保存できなくても結果表示は優先する */
    }
  }
  function escapeHtml(value) {
    // questions.json は自分たちで管理するデータとはいえ、将来的な自動更新
    // (スクレイピング等)や表記ゆれ("<"や"&"を含む条文引用など)で
    // 表示が崩れたり意図しないHTMLとして解釈されたりしないよう、
    // 動的に挿入するテキストは必ずエスケープする。
    if (value === undefined || value === null) return "";
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }
  function formatTime(sec) {
    const m = Math.floor(sec / 60).toString().padStart(2, "0");
    const s = Math.floor(sec % 60).toString().padStart(2, "0");
    return `${m}:${s}`;
  }
  function globalAccuracy() {
    const stats = loadStats();
    let c = 0, t = 0;
    Object.values(stats).forEach(s => { c += s.correct; t += s.total; });
    if (t === 0) return null;
    return Math.round((c / t) * 100);
  }
  function updateHeaderStat() {
    const el = document.getElementById("global-stat-value");
    const acc = globalAccuracy();
    el.textContent = acc === null ? "--%" : `${acc}%`;
  }

  // ---------------- データ読み込み ----------------
  function init() {
    fetch("questions.json", { cache: "no-store" })
      .then(res => {
        if (!res.ok) throw new Error("questions.json の取得に失敗しました");
        return res.json();
      })
      .then(json => {
        DATA = json;
        CAT_MAP = {};
        DATA.categories.forEach(c => (CAT_MAP[c.id] = c.name));
        document.getElementById("footer-updated").textContent =
          DATA.meta && DATA.meta.lastUpdated ? DATA.meta.lastUpdated : "-";
        state.selectedCats = new Set(DATA.categories.map(c => c.id));
        updateHeaderStat();
        renderHome();
      })
      .catch(err => {
        APP.innerHTML = `<div class="empty-state">
          <p>問題データの読み込みに失敗しました。</p>
          <p style="font-size:12px;color:var(--muted)">${err.message}</p>
        </div>`;
      });

    // シグナル認識モードは任意機能。取得に失敗してもメインのクイズ機能には
    // 影響させず、ホーム画面でそのモードのカードを無効表示にするだけにする。
    fetch("signals.json", { cache: "no-store" })
      .then(res => {
        if (!res.ok) throw new Error("signals.json の取得に失敗しました");
        return res.json();
      })
      .then(json => {
        SIGNALS = json.signals || [];
        SIGNAL_LEGEND = json.legend || [];
        if (state.screen === "home") renderHome();
      })
      .catch(() => {
        SIGNALS = null;
      });

    // 模擬審査会(MODE 06)も任意機能。exam.json と exam_figures.json の
    // 両方が揃って初めて使えるので、片方でも失敗したらカードを無効にする。
    Promise.all([
      fetch("exam.json", { cache: "no-store" }).then(r => {
        if (!r.ok) throw new Error("exam.json の取得に失敗しました");
        return r.json();
      }),
      fetch("exam_figures.json", { cache: "no-store" }).then(r => {
        if (!r.ok) throw new Error("exam_figures.json の取得に失敗しました");
        return r.json();
      }),
    ]).then(([ex, fg]) => {
      EXAM = ex;
      EXAM_FIGURES = (fg && fg.figures) || {};
      if (state.screen === "home") renderHome();
    }).catch(() => {
      EXAM = null;
      EXAM_FIGURES = null;
    });

    // 反則一覧・反則クイズも任意機能。取得に失敗してもメインのクイズ機能には
    // 影響させず、ホーム画面でそのカードを無効表示にするだけにする。
    fetch("fouls.json", { cache: "no-store" })
      .then(res => {
        if (!res.ok) throw new Error("fouls.json の取得に失敗しました");
        return res.json();
      })
      .then(json => {
        // 反則一覧はあいうえお順で見せる(名称で引けないと探せないため)。
        // 並べ替えのキーは fouls.json の yomi。localeCompare の "ja" 照合は
        // 濁音・半濁音も五十音順に扱う。fouls.json 自体もあいうえお順で
        // 保存してあるが、追記されたものが自動で正しい位置に入るよう
        // 実行時にも並べ替えている。
        FOULS = (json.fouls || []).slice().sort((a, b) =>
          String(a.yomi || a.name).localeCompare(String(b.yomi || b.name), "ja"));
        if (state.screen === "home") renderHome();
      })
      .catch(() => {
        FOULS = null;
      });

    // 試合の流れ(MODE 07)も任意機能。読み物だけの画面なので、取得に失敗しても
    // ホーム画面でカードを無効表示にするだけにする。
    fetch("flow.json", { cache: "no-store" })
      .then(res => {
        if (!res.ok) throw new Error("flow.json の取得に失敗しました");
        return res.json();
      })
      .then(json => {
        FLOW = json;
        if (state.screen === "home") renderHome();
      })
      .catch(() => {
        FLOW = null;
      });

    // 施設・用具の解説(MODE 08)も読み物の任意機能。
    fetch("facility.json", { cache: "no-store" })
      .then(res => {
        if (!res.ok) throw new Error("facility.json の取得に失敗しました");
        return res.json();
      })
      .then(json => {
        FACILITY = json;
        if (state.screen === "home") renderHome();
      })
      .catch(() => {
        FACILITY = null;
      });
  }

  // ---------------- ホーム画面 ----------------
  function renderHome() {
    state.screen = "home";
    const stats = loadStats();
    const wrongCount = loadWrong().size;
    const signalBest = loadSignalBest();
    const signalReady = Array.isArray(SIGNALS) && SIGNALS.length > 0;
    const signalCardBody = signalReady
      ? `ハンドシグナル${SIGNALS.length}件の図・名称・動作説明の一覧。`
      : "読み込み中、またはこの端末では利用できません。";

    const foulReady = Array.isArray(FOULS) && FOULS.length >= FOUL_CHOICE_COUNT;
    const foulBest = loadFoulBest();
    const examBest = loadExamBest();
    const examReady = !!(EXAM && EXAM_FIGURES && Array.isArray(SIGNALS) && SIGNALS.length > 0);
    const examCardBody = examReady
      ? (examBest
          ? `自己ベスト: ${examBest.score} / ${examBest.total} 点。実物の審査会と同じ構成・${EXAM.meta.totalItems}項目・${EXAM.meta.totalPoints}点満点で通して解きます。`
          : `実物のC級審査会筆記試験と同じ構成(問1〜問7)・同じ出題数(${EXAM.meta.totalItems}項目)・同じ配点(${EXAM.meta.totalPoints}点満点)で、1枚の答案を通して解きます。問題文は自作です。`)
      : "模擬審査会のデータ(exam.json / exam_figures.json / signals.json)を読み込めませんでした。";
    const foulCardBody = foulReady
      ? `プレー中の反則を名称と説明でまとめた一覧(${FOULS.length}件・あいうえお順)。`
      : "読み込み中、またはこの端末では利用できません。";

    // 試合の流れは覚える数値(公式ウォームアップ6分・インターバル3分など)が
    // 要なので、カードの説明にも数値が載っていることが分かる文言を出す。
    const flowReady = !!(FLOW && Array.isArray(FLOW.phases) && FLOW.phases.length > 0);
    const flowStepCount = flowReady
      ? FLOW.phases.reduce((n, ph) => n + (ph.steps ? ph.steps.length : 0), 0)
      : 0;
    const flowCardBody = flowReady
      ? `小学生の試合に合わせた、審判から見た試合1件分の進行(${FLOW.phases.length}場面・${flowStepCount}項目)。ウォームアップやインターバルなど大会ごとに違う時間は、自分で書き換えて保存できます。`
      : "読み込み中、またはこの端末では利用できません。";
    const facilityReady = !!(FACILITY && Array.isArray(FACILITY.items) && FACILITY.items.length > 0);
    const facilityCardBody = facilityReady
      ? `コート・ネット・ボール・ユニフォームなど${FACILITY.items.length}項目の解説。検索窓で調べられます(一般6人制・筆記試験の値)。`
      : "読み込み中、またはこの端末では利用できません。";

    const catPills = DATA.categories.map(c => {
      const n = DATA.questions.filter(q => q.category === c.id).length;
      const active = state.selectedCats.has(c.id);
      return `<button class="cat-pill ${active ? "active" : ""}" data-cat="${escapeHtml(c.id)}">
        ${escapeHtml(c.name)} <span class="count">${n}</span>
      </button>`;
    }).join("");

    const statBars = DATA.categories.map(c => {
      const s = stats[c.id];
      const pct = s && s.total ? Math.round((s.correct / s.total) * 100) : 0;
      return `<div class="stat-bar-row">
        <span class="cat-name">${escapeHtml(c.name)}</span>
        <span class="stat-bar-track"><span class="stat-bar-fill" style="width:${pct}%"></span></span>
        <span class="stat-bar-pct">${s && s.total ? pct + "%" : "-"}</span>
      </div>`;
    }).join("");

    APP.innerHTML = `
      <details class="notice-banner">
        <summary>ご利用上の注意(タップで開く)</summary>
        本アプリは個人が作成した<strong>非公式の学習教材</strong>です。(公財)日本バレーボール協会・神奈川県バレーボール協会・相模原バレーボール協会とは無関係です。<strong>C級審判員資格(6人制競技規則・一般共通)の筆記試験対策</strong>を目的としており、コート・ネット高さ・ボール・得点・リベロ制度などは<strong>一般6人制の標準ルールを基準</strong>にしています(実際のC級筆記試験が一般6人制ルールで出題されることは、相模原バレーボール協会提供の実物練習問題で確認済みです)。小学生の試合を実際に運営する際に適用される付録2の特別ルール(コート16m×8m等)とは数値が異なりますのでご注意ください。掲載内容は参考情報であり、正誤の最終確認は必ず最新の公式ルールブック・受験要項で行ってください。「シグナル一覧」の図は、規則書の動作説明文をもとに独自に描き起こしたオリジナルの簡易図であり、公式のイラストそのものではありません。図中の<strong>青い数字バッジ(指の本数)や青い動きの矢印</strong>は覚えやすさのために独自に足したもので、実際のハンドシグナルには含まれません。実際の細かい所作は必ず公式の審判実技マニュアルの図で確認してください。
      </details>
      <div class="home-tabs" role="tablist">
        <button type="button" class="home-tab" role="tab" data-tab="practice">実践モード<small>試合中のルール確認</small></button>
        <button type="button" class="home-tab" role="tab" data-tab="exam">試験モード<small>問題演習・模擬試験</small></button>
      </div>

      <div class="home-pane" data-pane="practice">
        <div class="mode-grid">
        <button class="mode-card" id="btn-flow" ${flowReady ? "" : "disabled"}>
          <span class="num">MODE 07</span>
          <h2>試合の流れ</h2>
          <p>${flowCardBody}</p>
        </button>
        <button class="mode-card" id="btn-facility" ${facilityReady ? "" : "disabled"}>
          <span class="num">MODE 08</span>
          <h2>施設・用具の解説(検索)</h2>
          <p>${facilityCardBody}</p>
        </button>
        <button class="mode-card" id="btn-signal" ${signalReady ? "" : "disabled"}>
          <span class="num">MODE 04</span>
          <h2>ハンドシグナル一覧</h2>
          <p>${signalCardBody}</p>
        </button>
        <button class="mode-card" id="btn-fouls" ${foulReady ? "" : "disabled"}>
          <span class="num">MODE 05</span>
          <h2>反則一覧</h2>
          <p>${foulCardBody}</p>
        </button>
        </div>
      </div>

      <div class="home-pane" data-pane="exam">
        <div class="mode-grid">
        <button class="mode-card primary" id="btn-exam">
          <span class="num">MODE 01</span>
          <h2>模擬試験</h2>
          <p>本番想定・${EXAM_SIZE}問${Math.round(EXAM_TIME_SEC / 60)}分・合否判定つき。全カテゴリからランダム出題。</p>
        </button>
        <button class="mode-card" id="btn-practice">
          <span class="num">MODE 02</span>
          <h2>演習モード</h2>
          <p>カテゴリを選んでコツコツ演習。1問ごとに解説つきで確認できます。</p>
        </button>
        <button class="mode-card" id="btn-review" ${wrongCount === 0 ? "disabled" : ""}>
          <span class="num">MODE 03</span>
          <h2>苦手問題の復習</h2>
          <p>${wrongCount > 0 ? `過去に間違えた ${wrongCount} 問だけを出題します。` : "間違えた問題はまだありません。"}</p>
        </button>
        <button class="mode-card" id="btn-signal-quiz" ${signalReady ? "" : "disabled"}>
          <span class="num">MODE 04</span>
          <h2>シグナル認識クイズ</h2>
          <p>図と名称を当てるクイズ。${signalBest ? `自己ベスト: ${signalBest.correct} / ${signalBest.total} 問。` : ""}</p>
        </button>
        <button class="mode-card" id="btn-foul-quiz" ${foulReady ? "" : "disabled"}>
          <span class="num">MODE 05</span>
          <h2>反則クイズ</h2>
          <p>反則の名称と説明を当てる一問一答。${foulBest ? `自己ベスト: ${foulBest.correct} / ${foulBest.total} 問。` : ""}</p>
        </button>
        <button class="mode-card" id="btn-exam06" ${examReady ? "" : "disabled"}>
          <span class="num">MODE 06</span>
          <h2>模擬審査会(本番形式)</h2>
          <p>${examCardBody}</p>
        </button>
        <div class="mode-card" style="cursor:default;">
          <span class="num">STATUS</span>
          <h2>学習の記録</h2>
          <p>正答率や間違えた問題数はこの端末(ブラウザ)に保存されます。</p>
        </div>
        </div>

      <p class="section-title">演習モードの出題カテゴリ</p>
      <div class="cat-list" id="cat-list">${catPills}</div>
      <div class="start-actions">
        <button class="btn btn-primary" id="btn-start-practice">選んだカテゴリで演習を始める</button>
        <button class="btn btn-ghost" id="btn-select-all">全選択</button>
      </div>

      </div>

      <div class="home-pane" data-pane="exam">
        <p class="section-title" style="margin-top:34px;">カテゴリ別 正答率</p>
        <div class="breakdown">${statBars}</div>
      </div>
    `;

    const setHomeTab = tab => {
      state.homeTab = tab;
      try { localStorage.setItem(STORAGE_HOME_TAB, tab); } catch (e) { /* 保存できなくても続行 */ }
      document.querySelectorAll(".home-tab").forEach(b =>
        b.classList.toggle("active", b.dataset.tab === tab));
      document.querySelectorAll(".home-pane").forEach(p => { p.hidden = p.dataset.pane !== tab; });
    };
    document.querySelectorAll(".home-tab").forEach(b =>
      b.addEventListener("click", () => setHomeTab(b.dataset.tab)));
    let initialTab = state.homeTab;
    if (!initialTab) { try { initialTab = localStorage.getItem(STORAGE_HOME_TAB); } catch (e) { /* 無視 */ } }
    setHomeTab(initialTab === "exam" ? "exam" : "practice");

    document.getElementById("btn-exam").addEventListener("click", startExam);
    document.getElementById("btn-review").addEventListener("click", startReview);
    if (signalReady) {
      // まず一覧(学習)を見せ、そこから出題へ進ませる(MODE 05の反則と同じ流れ)。
      document.getElementById("btn-signal").addEventListener("click", renderSignalList);
    }
    if (signalReady) document.getElementById("btn-signal-quiz").addEventListener("click", startSignalMode);
    if (foulReady) document.getElementById("btn-foul-quiz").addEventListener("click", startFoulQuiz);
    if (foulReady) {
      document.getElementById("btn-fouls").addEventListener("click", renderFoulList);
    }
    if (examReady) {
      document.getElementById("btn-exam06").addEventListener("click", renderExam);
    }
    if (flowReady) {
      document.getElementById("btn-flow").addEventListener("click", renderFlow);
    }
    if (facilityReady) {
      document.getElementById("btn-facility").addEventListener("click", renderFacility);
    }
    document.getElementById("btn-practice").addEventListener("click", () => {
      window.scrollTo({ top: document.getElementById("cat-list").offsetTop - 100, behavior: "smooth" });
    });
    document.getElementById("btn-start-practice").addEventListener("click", () => startPractice());
    document.getElementById("btn-select-all").addEventListener("click", () => {
      state.selectedCats = new Set(DATA.categories.map(c => c.id));
      document.querySelectorAll(".cat-pill").forEach(p => p.classList.add("active"));
    });
    document.querySelectorAll(".cat-pill").forEach(btn => {
      btn.addEventListener("click", () => {
        const cat = btn.dataset.cat;
        if (state.selectedCats.has(cat)) {
          if (state.selectedCats.size > 1) state.selectedCats.delete(cat);
        } else {
          state.selectedCats.add(cat);
        }
        // 再描画するとページ最上部へ戻ってしまうため、見た目だけ更新する
        document.querySelectorAll(".cat-pill").forEach(p => {
          p.classList.toggle("active", state.selectedCats.has(p.dataset.cat));
        });
      });
    });
    window.scrollTo({ top: 0, behavior: "auto" });
  }

  // ---------------- モード開始 ----------------
  function startPractice() {
    const pool = DATA.questions.filter(q => state.selectedCats.has(q.category));
    if (pool.length === 0) return;
    beginQuiz("practice", shuffle(pool));
  }

  function startExam() {
    const pool = shuffle(DATA.questions).slice(0, Math.min(EXAM_SIZE, DATA.questions.length));
    // remainingSec は beginQuiz (→renderQuestion) より前に設定する。
    // 後で設定すると、開始直後の描画で timer が 00:00 のまま一瞬表示されてしまう。
    state.remainingSec = EXAM_TIME_SEC;
    beginQuiz("exam", pool);
    startTimer();
  }

  function startReview() {
    const wrong = loadWrong();
    const pool = DATA.questions.filter(q => wrong.has(q.id));
    if (pool.length === 0) return;
    beginQuiz("review", shuffle(pool));
  }

  // 正解がデータ上Aに偏っているため、出題のたびに4択の並びを入れ替える(○×は固定)。
  // answer も並び替え後の位置に付け替えた「複製」を返す(DATA本体は変えない)。
  function shuffleChoices(q) {
    if (q.type !== "single" || q.choices.length < 3) return q;
    const order = shuffle(q.choices.map((_, i) => i));
    return { ...q, choices: order.map(i => q.choices[i]), answer: order.indexOf(q.answer) };
  }

  function beginQuiz(mode, queue) {
    stopTimer();
    state.mode = mode;
    state.queue = queue.map(shuffleChoices);
    state.index = 0;
    state.answers = [];
    state.screen = "quiz";
    renderQuestion();
  }

  function startTimer() {
    stopTimer();
    state.timerId = setInterval(() => {
      state.remainingSec -= 1;
      updateTimerDisplay();
      if (state.remainingSec <= 0) {
        stopTimer();
        finishQuiz();
      }
    }, 1000);
  }
  function stopTimer() {
    if (state.timerId) clearInterval(state.timerId);
    state.timerId = null;
  }
  function updateTimerDisplay() {
    const el = document.getElementById("exam-timer");
    if (!el) return;
    el.textContent = formatTime(Math.max(0, state.remainingSec));
    el.classList.toggle("low", state.remainingSec <= 60);
  }

  // ---------------- クイズ画面 ----------------
  function renderQuestion() {
    const q = state.queue[state.index];
    const total = state.queue.length;
    const pct = Math.round((state.index / total) * 100);

    const modeLabel = { practice: "演習モード", exam: "模擬試験", review: "苦手問題の復習" }[state.mode];

    const timerHtml = state.mode === "exam"
      ? `<span class="timer" id="exam-timer">${formatTime(state.remainingSec)}</span>`
      : "";

    const letters = q.type === "truefalse" ? ["○", "×"] : PRACTICE_LETTERS;
    const choicesHtml = q.choices.map((c, i) => `
      <button class="choice-btn" data-index="${i}">
        <span class="letter">${letters[i] || (i + 1)}</span>
        <span>${escapeHtml(c)}</span>
      </button>
    `).join("");

    const verifyBadge = q.verifyNote
      ? `<span class="verify-tag" title="${escapeHtml(q.verifyNote)}">⚠ 地域・年度で異なる場合あり</span>`
      : "";

    APP.innerHTML = `
      <div class="quiz-topbar">
        <span>${modeLabel}｜問 ${state.index + 1} / ${total}</span>
        <span class="quiz-progress-track"><span class="quiz-progress-fill" style="width:${pct}%"></span></span>
        ${timerHtml}
      </div>
      <div class="q-card">
        <span class="q-cat-tag">${escapeHtml(CAT_MAP[q.category] || "その他")}</span>
        ${verifyBadge}
        <p class="q-text">${escapeHtml(q.question)}</p>
        <div class="choices" id="choices">${choicesHtml}</div>
        <div id="explanation-slot"></div>
      </div>
      <div class="quiz-nav">
        <button class="btn btn-ghost" id="btn-quit">中断してホームへ</button>
        <button class="btn btn-primary hidden" id="btn-next">${state.index + 1 < total ? "次の問題へ" : "結果を見る"}</button>
      </div>
    `;

    document.getElementById("btn-quit").addEventListener("click", () => {
      stopTimer();
      renderHome();
    });

    document.querySelectorAll(".choice-btn").forEach(btn => {
      btn.addEventListener("click", () => onChoose(parseInt(btn.dataset.index, 10)));
    });
    window.scrollTo({ top: 0, behavior: "auto" });
  }

  function onChoose(chosenIndex) {
    const q = state.queue[state.index];
    const correct = chosenIndex === q.answer;

    document.querySelectorAll(".choice-btn").forEach((btn, i) => {
      btn.disabled = true;
      if (i === q.answer) btn.classList.add("correct");
      else if (i === chosenIndex) btn.classList.add("incorrect");
    });

    document.getElementById("explanation-slot").innerHTML = `
      <div class="explanation ${correct ? "" : "wrong-tone"}">
        <strong>${correct ? "正解です。" : "不正解。"}</strong> ${escapeHtml(q.explanation)}
        ${q.verifyNote ? `<br><span class="explanation-note">※ ${escapeHtml(q.verifyNote)}</span>` : ""}
      </div>
    `;

    document.getElementById("btn-next").classList.remove("hidden");
    document.getElementById("btn-next").onclick = () => {
      state.answers.push({ id: q.id, category: q.category, correct, chosenIndex });
      recordAnswer(q, correct);
      updateHeaderStat();
      if (state.index + 1 < state.queue.length) {
        state.index += 1;
        renderQuestion();
      } else {
        finishQuiz();
      }
    };
  }

  // ---------------- 結果画面 ----------------
  function finishQuiz() {
    stopTimer();
    state.screen = "result";

    // タイムアップで未回答が残っている場合は不正解として記録
    const answeredIds = new Set(state.answers.map(a => a.id));
    state.queue.forEach(q => {
      if (!answeredIds.has(q.id)) {
        state.answers.push({ id: q.id, category: q.category, correct: false, chosenIndex: -1, unanswered: true });
        recordAnswer(q, false);
      }
    });

    const total = state.answers.length;
    const correctCount = state.answers.filter(a => a.correct).length;
    const pct = total ? Math.round((correctCount / total) * 100) : 0;
    const passLine = (DATA.meta && DATA.meta.passLine) || 70;
    const isExam = state.mode === "exam";
    const passed = pct >= passLine;

    const byCat = {};
    state.answers.forEach(a => {
      if (!byCat[a.category]) byCat[a.category] = { c: 0, t: 0 };
      byCat[a.category].t += 1;
      if (a.correct) byCat[a.category].c += 1;
    });
    const breakdownHtml = Object.keys(byCat).map(catId => {
      const s = byCat[catId];
      const p = Math.round((s.c / s.t) * 100);
      return `<div class="stat-bar-row">
        <span class="cat-name">${escapeHtml(CAT_MAP[catId] || catId)}</span>
        <span class="stat-bar-track"><span class="stat-bar-fill" style="width:${p}%"></span></span>
        <span class="stat-bar-pct">${s.c}/${s.t}</span>
      </div>`;
    }).join("");

    const mistakes = state.answers.filter(a => !a.correct);
    const mistakeHtml = mistakes.length === 0
      ? `<p style="color:var(--muted)">間違えた問題はありませんでした。お見事です。</p>`
      : mistakes.map(a => {
          const q = state.queue.find(x => x.id === a.id) || DATA.questions.find(x => x.id === a.id);
          const yourAns = a.unanswered || a.chosenIndex < 0 ? "(未回答)" : q.choices[a.chosenIndex];
          const badge = q.verifyNote ? `<span class="verify-tag" style="margin:0 0 6px;">⚠ 地域・年度で異なる場合あり</span>` : "";
          return `<div class="mistake-item">
            ${badge}
            <p class="mi-q">${escapeHtml(q.question)}</p>
            <p class="mi-your">あなたの回答: ${escapeHtml(yourAns)}</p>
            <p class="mi-correct">正解: ${escapeHtml(q.choices[q.answer])}</p>
            <p style="color:var(--ink);font-weight:500;font-size:13px;">${escapeHtml(q.explanation)}</p>
          </div>`;
        }).join("");

    APP.innerHTML = `
      <div class="result-board">
        ${isExam ? `<span class="result-badge ${passed ? "pass" : "fail"}">${passed ? "合格ライン到達" : "合格ラインに届かず"}</span>` : ""}
        <div class="result-score">${correctCount}<span> / ${total} 問正解</span></div>
        <p class="result-sub">正答率 ${pct}%${isExam ? `（合格ラインの目安: ${passLine}%）` : ""}</p>
      </div>

      <p class="section-title">カテゴリ別の結果</p>
      <div class="breakdown">${breakdownHtml}</div>

      <p class="section-title">間違えた問題（${mistakes.length}問）</p>
      <div class="mistake-list">${mistakeHtml}</div>

      <div class="result-actions">
        <button class="btn btn-primary" id="btn-retry-mistakes" ${mistakes.length === 0 ? "disabled" : ""}>間違えた問題だけ復習する</button>
        <button class="btn btn-ghost" id="btn-back-home">ホームへ戻る</button>
      </div>
    `;

    document.getElementById("btn-back-home").addEventListener("click", renderHome);
    document.getElementById("btn-retry-mistakes").addEventListener("click", () => {
      const ids = new Set(mistakes.map(m => m.id));
      const pool = DATA.questions.filter(q => ids.has(q.id));
      beginQuiz("review", shuffle(pool));
    });
    window.scrollTo({ top: 0, behavior: "auto" });
  }

  // ---------------- シグナル認識モード ----------------
  // 通常のクイズ(questions.json)とはデータ形状が違うため、専用の画面と
  // 状態(sigState)を用意する。localStorageへの正誤記録(recordAnswer)は
  // カテゴリ別正答率の意味を薄めてしまうため行わず、自己ベストのみ保存する。

  // 図(signal.image, images/signals/配下のイラスト)は学習画面と出題画面で
  // 同じものを使う(図に反則名は書かれていない)。学習と出題の差は、図の
  // 表示サイズ(style.css)と、図に添える説明文をHTML側で出すかどうかで付けている。

  // 学習画面: 全シグナルを図＋名称＋動作説明で一覧する。ここから出題へ進む。
  function renderSignalList() {
    state.screen = "signalList";
    // 名称は図と同じ白枠の中(図の真下)にキャプションとして置く。横に並べる
    // だけだと、特に画面の狭い端末で図と名前が離れて読めなかった
    // (「一覧に反則名称も画像と合わせて載せてほしい」2026-08-28の指摘)。
    const cardsHtml = SIGNALS.map((s, i) => `
      <div class="signal-study-card">
        <div class="signal-study-fig">
          <div class="signal-study-svg"><img src="${s.image}" alt="${escapeHtml(s.name)}"></div>
          <p class="signal-study-name">${i + 1}. ${escapeHtml(s.name)}</p>
        </div>
        <div class="signal-study-body">
          <p>${escapeHtml(s.hint || "")}</p>
        </div>
      </div>
    `).join("");

    const legendHtml = SIGNAL_LEGEND.length
      ? `<details class="signal-legend" open>
           <summary>図の読み方(手のひらの向き・動きの表し方)</summary>
           <div class="signal-legend-grid">
             ${SIGNAL_LEGEND.map(l => `
               <div class="signal-legend-item">
                 <div class="signal-legend-fig">${l.svg}</div>
                 <p>${escapeHtml(l.label)}</p>
               </div>`).join("")}
           </div>
         </details>`
      : "";

    APP.innerHTML = `
      <p class="section-title">ハンドシグナル一覧(${SIGNALS.length}件)</p>
      <div class="notice-banner">
        図は規則書の動作説明文をもとに作成した<strong>オリジナルのイラスト</strong>で、公式のイラストそのものではありません。
        実際の細かい所作は必ず公式の審判実技マニュアルの図で確認してください。
      </div>
      ${legendHtml}
      <div class="signal-study-list">${cardsHtml}</div>
      <div class="result-actions">
        <button class="btn btn-ghost" id="btn-back-home">ホームへ戻る</button>
      </div>
    `;

    document.getElementById("btn-back-home").addEventListener("click", renderHome);
    window.scrollTo({ top: 0, behavior: "auto" });
  }

  function buildSignalQuestion(signal, pool) {
    const direction = Math.random() < 0.5 ? "toName" : "toPicto";
    const others = shuffle(pool.filter(s => s.id !== signal.id)).slice(0, SIGNAL_CHOICE_COUNT - 1);
    const choiceSignals = shuffle([signal, ...others]);
    const correctIndex = choiceSignals.findIndex(s => s.id === signal.id);
    return { signal, direction, choiceSignals, correctIndex };
  }

  function startSignalMode() {
    if (!Array.isArray(SIGNALS) || SIGNALS.length < SIGNAL_CHOICE_COUNT) return;
    stopTimer();
    const queue = shuffle(SIGNALS).map(sig => buildSignalQuestion(sig, SIGNALS));
    sigState = { queue, index: 0, correctCount: 0, mistakes: [] };
    state.screen = "signalQuiz";
    renderSignalQuestion();
  }

  function renderSignalQuestion() {
    const item = sigState.queue[sigState.index];
    const total = sigState.queue.length;
    const pct = Math.round((sigState.index / total) * 100);

    let bodyHtml;
    if (item.direction === "toName") {
      const choicesHtml = item.choiceSignals.map((s, i) => `
        <button class="choice-btn" data-index="${i}">
          <span class="letter">${PRACTICE_LETTERS[i]}</span>
          <span>${escapeHtml(s.name)}</span>
        </button>
      `).join("");
      bodyHtml = `
        <p class="q-text">このシグナルが示す反則・合図は次のうちどれか。</p>
        <div class="signal-figure-wrap"><img src="${item.signal.image}" alt=""></div>
        <div class="choices" id="choices">${choicesHtml}</div>
      `;
    } else {
      const thumbsHtml = item.choiceSignals.map((s, i) => `
        <button class="signal-thumb-btn" data-index="${i}"><img src="${s.image}" alt=""></button>
      `).join("");
      bodyHtml = `
        <p class="q-text">「${escapeHtml(item.signal.name)}」を示す図は次のうちどれか。</p>
        <div class="signal-thumb-grid" id="choices">${thumbsHtml}</div>
      `;
    }

    APP.innerHTML = `
      <div class="quiz-topbar">
        <span>シグナル認識｜問 ${sigState.index + 1} / ${total}</span>
        <span class="quiz-progress-track"><span class="quiz-progress-fill" style="width:${pct}%"></span></span>
      </div>
      <div class="q-card">
        <span class="q-cat-tag">審判員の役割・シグナル</span>
        ${bodyHtml}
        <div id="explanation-slot"></div>
      </div>
      <div class="quiz-nav">
        <button class="btn btn-ghost" id="btn-quit">中断してホームへ</button>
        <button class="btn btn-primary hidden" id="btn-next">${sigState.index + 1 < total ? "次の問題へ" : "結果を見る"}</button>
      </div>
    `;

    document.getElementById("btn-quit").addEventListener("click", renderHome);
    document.querySelectorAll("#choices > button").forEach(btn => {
      btn.addEventListener("click", () => onChooseSignal(parseInt(btn.dataset.index, 10)));
    });
    window.scrollTo({ top: 0, behavior: "auto" });
  }

  function onChooseSignal(chosenIndex) {
    const item = sigState.queue[sigState.index];
    const correct = chosenIndex === item.correctIndex;
    const buttons = document.querySelectorAll("#choices > button");

    buttons.forEach((btn, i) => {
      btn.disabled = true;
      if (i === item.correctIndex) btn.classList.add("correct");
      else if (i === chosenIndex) btn.classList.add("incorrect");
    });

    if (correct) {
      sigState.correctCount += 1;
    } else {
      sigState.mistakes.push(item.signal);
    }

    document.getElementById("explanation-slot").innerHTML = `
      <div class="explanation ${correct ? "" : "wrong-tone"}">
        <strong>${correct ? "正解です。" : "不正解。"}</strong>
        正解は「${escapeHtml(item.signal.name)}」。${escapeHtml(item.signal.hint || "")}
      </div>
    `;

    document.getElementById("btn-next").classList.remove("hidden");
    document.getElementById("btn-next").onclick = () => {
      if (sigState.index + 1 < sigState.queue.length) {
        sigState.index += 1;
        renderSignalQuestion();
      } else {
        finishSignalRound();
      }
    };
  }

  function finishSignalRound() {
    state.screen = "signalResult";
    const total = sigState.queue.length;
    const correctCount = sigState.correctCount;
    const pct = total ? Math.round((correctCount / total) * 100) : 0;
    saveSignalBest(correctCount, total);

    const mistakeHtml = sigState.mistakes.length === 0
      ? `<p style="color:var(--muted)">間違えたシグナルはありませんでした。お見事です。</p>`
      : sigState.mistakes.map(s => `
          <div class="mistake-item">
            <div class="signal-figure-wrap" style="max-width:150px;margin:0 0 8px;"><img src="${s.image}" alt="${escapeHtml(s.name)}"></div>
            <p class="mi-q">${escapeHtml(s.name)}</p>
            <p style="color:var(--ink);font-weight:500;font-size:13px;">${escapeHtml(s.hint || "")}</p>
          </div>
        `).join("");

    APP.innerHTML = `
      <div class="result-board">
        <div class="result-score">${correctCount}<span> / ${total} 問正解</span></div>
        <p class="result-sub">正答率 ${pct}%</p>
      </div>

      <p class="section-title">間違えたシグナル(${sigState.mistakes.length}件)</p>
      <div class="mistake-list">${mistakeHtml}</div>

      <div class="result-actions">
        <button class="btn btn-primary" id="btn-signal-retry">もう一度挑戦する</button>
        <button class="btn btn-ghost" id="btn-back-siglist">シグナル一覧を見る</button>
        <button class="btn btn-ghost" id="btn-back-home">ホームへ戻る</button>
      </div>
    `;

    document.getElementById("btn-back-home").addEventListener("click", renderHome);
    document.getElementById("btn-back-siglist").addEventListener("click", renderSignalList);
    document.getElementById("btn-signal-retry").addEventListener("click", startSignalMode);
    window.scrollTo({ top: 0, behavior: "auto" });
  }

  // ---------------- 模擬審査会(MODE 06) ----------------
  // 実物のC級審査会筆記試験と同じ構成(問1〜問7)・出題数(66項目)・配点
  // (問5のみ1項目2点、その他1項目1.5点、合計100点)で解く画面。
  // 通常のクイズと違い、1問ずつ出すのではなく**本番と同じように1枚の答案を
  // 最後まで解いてから採点する**。途中で正解を見せないのが本番形式の要点。
  //
  // 問題文は exam.json、図は exam_figures.json、問4の選択肢の図は
  // signals.json を流用する(同じ図を使い回すことで、MODE 04で覚えた図が
  // そのまま試験で問われる形になる)。
  //
  // 採点結果は localStorage の自己ベストのみ保存し、questions.json の
  // カテゴリ別正答率には反映しない(MODE 04/05と同じ意図的な設計)。

  const EXAM_INPUT = "exam-in";   // 解答欄に付けるクラス。採点時にここから値を読む

  function examItemPoints(block) {
    return typeof block.points === "number" ? block.points : EXAM.meta.defaultPoints;
  }

  // 選択肢の番号を①②③…で表示する。10を超える語群(問2)もあるので、
  // 丸数字が無い範囲は素の数字にフォールバックする。
  const CIRCLED = "①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳㉑㉒㉓㉔㉕㉖";
  function circled(n) {
    return n >= 1 && n <= CIRCLED.length ? CIRCLED.charAt(n - 1) : String(n);
  }

  function examChoiceList(choices) {
    return `<ul class="exam-choices">${choices.map((c, i) =>
      `<li><span class="exam-cno">${circled(i + 1)}</span>${escapeHtml(c)}</li>`).join("")}</ul>`;
  }

  // choices に配列を渡すと「① アタック」のように中身も出す。番号だけだと
  // 語群まで視線を往復しないと選べず、解答に時間がかかる。
  // 数値を渡した場合は番号だけ(問4のハンドシグナルは図が選択肢なので、
  // ここに名前を出すと答えが分かってしまう)。
  function examSelect(key, choices) {
    const list = Array.isArray(choices) ? choices : null;
    const count = list ? list.length : choices;
    const opts = ['<option value="">—</option>'].concat(
      Array.from({ length: count }, (_, i) => {
        const text = list ? `${circled(i + 1)} ${list[i]}` : circled(i + 1);
        return `<option value="${i + 1}">${escapeHtml(text)}</option>`;
      })).join("");
    const cls = list ? "exam-sel exam-sel-wide" : "exam-sel";
    return `<select class="${EXAM_INPUT} ${cls}" data-key="${key}">${opts}</select>`;
  }

  function renderExamBlock(sec, block, si, bi) {
    const key = `${si}-${bi}`;
    if (block.kind === "fill") {
      const head = block.prompt ? `<p class="exam-q">${escapeHtml(block.prompt)}</p>` : "";
      const rows = block.items.map((it, k) => `
        <div class="exam-blank">
          <span class="exam-blank-label">( ${escapeHtml(it.label)} )</span>
          ${examSelect(`${key}-${k}`, block.choices)}
        </div>`).join("");
      return `${head}${examChoiceList(block.choices)}
        <div class="exam-blank-grid${block.compact ? " compact" : ""}">${rows}</div>`;
    }
    if (block.kind === "choice") {
      const opts = block.choices.map((c, i) => `
        <label class="exam-opt">
          <input type="radio" class="${EXAM_INPUT}" data-key="${key}" name="ex-${key}" value="${i + 1}">
          <span class="exam-cno">${circled(i + 1)}</span>${escapeHtml(c)}
        </label>`).join("");
      return `<p class="exam-q">${escapeHtml(block.prompt)}</p>
        <div class="exam-opts">${opts}</div>`;
    }
    if (block.kind === "multi") {
      const opts = block.choices.map((c, i) => `
        <label class="exam-opt">
          <input type="checkbox" class="${EXAM_INPUT}" data-key="${key}" value="${i + 1}">
          <span class="exam-cno">${circled(i + 1)}</span>${escapeHtml(c)}
        </label>`).join("");
      return `<p class="exam-q">${escapeHtml(block.prompt || "")}
          <span class="exam-pick">${block.pick}つ選ぶ</span></p>
        <div class="exam-opts">${opts}</div>`;
    }
    if (block.kind === "signal") {
      // 問4の選択肢はハンドシグナルの図。図に反則名は書かれていないので、
      // MODE 04と同じ図をそのまま選択肢として並べられる。
      const figs = (sec.signalChoices || []).map((sid, i) => {
        const s = (SIGNALS || []).find(x => x.id === sid);
        return `<div class="exam-sigfig">
            <span class="exam-cno">${circled(i + 1)}</span>
            <div class="exam-sigfig-svg">${s ? `<img src="${s.image}" alt="">` : ""}</div>
          </div>`;
      }).join("");
      const rows = block.items.map((it, k) => `
        <div class="exam-case">
          <span class="exam-case-label">${escapeHtml(it.label)}</span>
          <span class="exam-case-text">${escapeHtml(it.text)}</span>
          ${examSelect(`${key}-${k}`, (sec.signalChoices || []).length)}
        </div>`).join("");
      return `<div class="exam-sigfig-grid">${figs}</div><div>${rows}</div>`;
    }
    if (block.kind === "tf") {
      const rows = block.items.map((it, k) => `
        <div class="exam-tf">
          <span class="exam-case-label">(${k + 1})</span>
          <span class="exam-case-text">${escapeHtml(it.text)}</span>
          <span class="exam-tf-btns">
            <label><input type="radio" class="${EXAM_INPUT}" data-key="${key}-${k}"
              name="ex-${key}-${k}" value="o">○</label>
            <label><input type="radio" class="${EXAM_INPUT}" data-key="${key}-${k}"
              name="ex-${key}-${k}" value="x">×</label>
          </span>
        </div>`).join("");
      return `<div>${rows}</div>`;
    }
    return "";
  }

  function renderExam() {
    state.screen = "exam06";
    const best = loadExamBest();
    const secHtml = EXAM.sections.map((sec, si) => {
      const fig = sec.figure && EXAM_FIGURES && EXAM_FIGURES[sec.figure]
        ? `<div class="exam-figure" data-zoom="1" role="button" tabindex="0" aria-label="図を拡大">${EXAM_FIGURES[sec.figure]}<span class="exam-figure-hint">🔍 図をタップで拡大</span></div>` : "";
      const blocks = sec.blocks.map((b, bi) =>
        `<div class="exam-block">${renderExamBlock(sec, b, si, bi)}</div>`).join("");
      const passage = sec.passage
        ? `<div class="exam-passage">${sec.passage.map(l =>
            `<p>${escapeHtml(l)}</p>`).join("")}</div>` : "";
      return `<section class="exam-section" id="exam-sec-${si}">
          <p class="exam-sec-head"><span>${escapeHtml(sec.no)}</span>${escapeHtml(sec.title)}</p>
          <p class="exam-lead">${escapeHtml(sec.lead)}</p>
          ${fig}${passage}${blocks}
        </section>`;
    }).join("");

    APP.innerHTML = `
      <p class="section-title">模擬審査会(本番形式)</p>
      <div class="notice-banner">
        実物のC級審査会筆記試験と<strong>同じ構成(問1〜問7)・同じ出題数(${EXAM.meta.totalItems}項目)・
        同じ配点(問5のみ1項目2点、その他1項目1.5点で合計${EXAM.meta.totalPoints}点)</strong>で作った模擬試験です。
        <strong>問題文はこのアプリの自作</strong>で、協会が作成した練習問題の複製ではありません。
        内容は演習モードの出典済み設問・解説と、規則書の公式ハンドシグナルのページを出典としています。
        実物の練習問題に合格点の記載がなかったため、<strong>合否判定は行わず得点だけを表示</strong>します。
        最後まで解いてから下の「採点する」を押してください。
      </div>
      ${best ? `<p class="exam-best">自己ベスト: ${best.score} / ${best.total} 点</p>` : ""}
      <div class="exam-paper">${secHtml}</div>
      <div class="result-actions">
        <button class="btn btn-primary" id="btn-exam-grade">採点する</button>
        <button class="btn btn-ghost" id="btn-back-home">ホームへ戻る</button>
      </div>
    `;
    document.getElementById("btn-back-home").addEventListener("click", renderHome);
    document.getElementById("btn-exam-grade").addEventListener("click", gradeExam);
    window.scrollTo({ top: 0, behavior: "auto" });
  }

  // 解答欄の値を key -> 値 で集める。ラジオは選択されたものだけ、
  // チェックボックスは配列で返す。
  function collectExamAnswers() {
    const out = {};
    APP.querySelectorAll("." + EXAM_INPUT).forEach(el => {
      const key = el.getAttribute("data-key");
      if (el.type === "checkbox") {
        if (!out[key]) out[key] = [];
        if (el.checked) out[key].push(Number(el.value));
      } else if (el.type === "radio") {
        if (el.checked) out[key] = el.value;
      } else {
        out[key] = el.value === "" ? null : Number(el.value);
      }
    });
    return out;
  }

  function gradeExam() {
    const got = collectExamAnswers();
    let score = 0;
    let correctItems = 0;
    const secResults = [];

    // 採点結果には「どんな問題だったか」も残す。番号だけ並べても、
    // 何を聞かれて何を選んだのかが後から分からず復習にならない。
    EXAM.sections.forEach((sec, si) => {
      let sCorrect = 0, sItems = 0, sScore = 0, sMax = 0;
      const blockResults = [];
      sec.blocks.forEach((block, bi) => {
        const key = `${si}-${bi}`;
        const pt = examItemPoints(block);
        const detail = [];
        const choiceText = i => (block.choices && block.choices[i - 1]) || "";

        if (block.kind === "fill" || block.kind === "signal") {
          block.items.forEach((it, k) => {
            const mine = got[`${key}-${k}`];
            const ok = mine === it.answer;
            sItems++; sMax += pt;
            if (ok) { sCorrect++; sScore += pt; }
            detail.push({
              label: it.label, ok: ok, qtext: it.text || "",
              mine: mine ? circled(mine) + (choiceText(mine) ? " " + choiceText(mine) : "") : "無解答",
              right: circled(it.answer) + (choiceText(it.answer) ? " " + choiceText(it.answer) : ""),
              note: it.note,
            });
          });
        } else if (block.kind === "tf") {
          block.items.forEach((it, k) => {
            const mine = got[`${key}-${k}`];
            const ok = (mine === "o") === it.answer && (mine === "o" || mine === "x");
            sItems++; sMax += pt;
            if (ok) { sCorrect++; sScore += pt; }
            detail.push({
              label: `(${k + 1})`, ok: ok, qtext: it.text,
              mine: mine === "o" ? "○" : mine === "x" ? "×" : "無解答",
              right: it.answer ? "○" : "×", note: it.note,
            });
          });
        } else if (block.kind === "choice") {
          const mine = got[key] ? Number(got[key]) : null;
          const ok = mine === block.answer;
          sItems++; sMax += pt;
          if (ok) { sCorrect++; sScore += pt; }
          detail.push({
            label: "", ok: ok, qtext: block.prompt || "",
            mine: mine ? circled(mine) + " " + choiceText(mine) : "無解答",
            right: circled(block.answer) + " " + choiceText(block.answer),
            note: block.note,
          });
        } else if (block.kind === "multi") {
          // 「5つ選ぶ」形式は、正解を1つ当てるごとに1項目分の加点。
          // 余分に選んだ分はその都度1項目分の減点にする(当てずっぽうで
          // 全部選べば満点になってしまうのを防ぐ)。0点未満にはしない。
          const mine = got[key] || [];
          const hit = mine.filter(v => block.answer.indexOf(v) >= 0).length;
          const over = mine.length - hit;
          const gain = Math.max(0, hit - over);
          sItems += block.pick; sMax += block.pick * pt;
          sCorrect += gain; sScore += gain * pt;
          detail.push({
            label: "", ok: gain === block.pick,
            qtext: block.prompt || sec.lead || "",
            mine: mine.length ? mine.sort((a, b) => a - b).map(circled).join(" ") : "無解答",
            right: block.answer.map(circled).join(" "),
            note: block.note,
            sub: `正解 ${hit} / 余分に選んだ ${over} → ${gain} 項目分の加点`,
            // 選択肢そのものを一覧で出す。番号だけでは何を選んだのか分からない。
            choiceList: (block.choices || []).map((c, i) => ({
              no: circled(i + 1), text: c,
              isAnswer: block.answer.indexOf(i + 1) >= 0,
              picked: mine.indexOf(i + 1) >= 0,
            })),
          });
        }
        blockResults.push({ prompt: block.prompt || "", kind: block.kind, detail: detail });
      });
      score += sScore; correctItems += sCorrect;
      secResults.push({ no: sec.no, title: sec.title, lead: sec.lead,
                        correct: sCorrect, items: sItems,
                        score: sScore, max: sMax, blocks: blockResults });
    });

    const total = EXAM.meta.totalPoints;
    const rounded = Math.round(score * 10) / 10;
    saveExamBest(rounded, total);

    const bars = secResults.map(r => `
      <div class="bd-row">
        <span class="bd-name">${escapeHtml(r.no)} ${escapeHtml(r.title)}</span>
        <span class="bd-track"><span class="bd-fill" style="width:${r.max ? (r.score / r.max * 100) : 0}%"></span></span>
        <span class="bd-val">${r.correct}/${r.items}項目 ${Math.round(r.score * 10) / 10}/${Math.round(r.max * 10) / 10}点</span>
      </div>`).join("");

    const itemHtml = d => `
      <div class="exam-review-item ${d.ok ? "ok" : "ng"}">
        ${d.qtext ? `<p class="exam-review-q">${d.label ? `<span class="exam-review-label">${escapeHtml(d.label)}</span>` : ""}${escapeHtml(d.qtext)}</p>` : ""}
        ${d.choiceList ? `<ul class="exam-review-choices">${d.choiceList.map(c => `
            <li class="${c.isAnswer ? "is-answer" : ""}${c.picked ? " is-picked" : ""}">
              <span class="exam-cno">${c.no}</span><span class="exam-review-ctext">${escapeHtml(c.text)}</span>
              ${c.isAnswer ? '<span class="exam-review-tag ans">正解</span>' : ""}
              ${c.picked ? '<span class="exam-review-tag pick">選んだ</span>' : ""}
            </li>`).join("")}</ul>` : ""}
        <p class="exam-review-head">
          <span class="exam-review-mark">${d.ok ? "正解" : "不正解"}</span>
          ${!d.qtext && d.label ? `<span class="exam-review-label">${escapeHtml(d.label)}</span>` : ""}
          <span>あなたの解答: ${escapeHtml(d.mine)}</span>
          <span>正解: ${escapeHtml(d.right)}</span>
        </p>
        ${d.sub ? `<p class="exam-review-sub">${escapeHtml(d.sub)}</p>` : ""}
        ${d.note ? `<p>${escapeHtml(d.note)}</p>` : ""}
      </div>`;

    const detailHtml = secResults.map(r => `
      <div class="exam-review">
        <p class="exam-sec-head"><span>${escapeHtml(r.no)}</span>${escapeHtml(r.title)}</p>
        ${r.blocks.map(b => `
          ${b.prompt ? `<p class="exam-review-prompt">${escapeHtml(b.prompt)}</p>` : ""}
          ${b.detail.map(itemHtml).join("")}`).join("")}
      </div>`).join("");

    APP.innerHTML = `
      <p class="section-title">模擬審査会の結果</p>
      <div class="result-card">
        <p class="result-score">${rounded} <span style="font-size:20px;">/ ${total} 点</span></p>
        <p>正解した項目: ${correctItems} / ${EXAM.meta.totalItems}</p>
        <p class="result-note">実物の練習問題に合格点の記載がなかったため、合否判定は行っていません。
        項目別の正誤と解説を下に出しているので、落とした所を規則書で確認してください。</p>
      </div>
      <p class="section-title">問別の得点</p>
      <div class="breakdown">${bars}</div>
      <p class="section-title">問題・解答と解説</p>
      ${detailHtml}
      <div class="result-actions">
        <button class="btn btn-primary" id="btn-exam-again">もう一度解く</button>
        <button class="btn btn-ghost" id="btn-back-home">ホームへ戻る</button>
      </div>
    `;
    document.getElementById("btn-exam-again").addEventListener("click", renderExam);
    document.getElementById("btn-back-home").addEventListener("click", renderHome);
    window.scrollTo({ top: 0, behavior: "auto" });
  }

  // ---------------- 反則一覧＆反則クイズ ----------------
  // あいうえお順の一覧に「あ行」「か行」…の見出しを差し込むための対応表。
  // 濁音・半濁音は清音と同じ行に入れる(五十音表と同じ扱い)。
  const KANA_ROWS = [
    ["あ", "あいうえおぁぃぅぇぉ"],
    ["か", "かきくけこがぎぐげご"],
    ["さ", "さしすせそざじずぜぞ"],
    ["た", "たちつてとだぢづでどっ"],
    ["な", "なにぬねの"],
    ["は", "はひふへほばびぶべぼぱぴぷぺぽ"],
    ["ま", "まみむめも"],
    ["や", "やゆよゃゅょ"],
    ["ら", "らりるれろ"],
    ["わ", "わをんゎ"],
  ];

  function kanaRowLabel(yomi) {
    const c = String(yomi || "").charAt(0);
    const row = KANA_ROWS.find(pair => pair[1].indexOf(c) >= 0);
    return row ? row[0] + "行" : "その他";
  }

  // fouls.json(反則の名称＋説明の一覧)を①そのまま読み物として表示する画面と、
  // ②その一覧データから自動生成する一問一答クイズの2つを提供する。
  // クイズ問題はquestions.jsonのような静的データではなく、fouls.jsonの
  // name/descriptionから実行時に組み立てる(シグナル認識モードと同じ考え方)。
  function renderFoulList() {
    state.screen = "foulList";
    let lastRow = "";
    const cardsHtml = FOULS.map(f => {
      const row = kanaRowLabel(f.yomi);
      const head = row === lastRow ? "" : `<p class="kana-row-head">${escapeHtml(row)}</p>`;
      lastRow = row;
      return `${head}
      <div class="mistake-item foul-card">
        <p class="mi-q">${escapeHtml(f.name)}</p>
        <p>${escapeHtml(f.description)}</p>
      </div>`;
    }).join("");

    APP.innerHTML = `
      <p class="section-title">反則一覧(${FOULS.length}件)</p>
      <div class="notice-banner">
        プレー中に起きる主な反則と、それに関わる規則を<strong>あいうえお順</strong>にまとめた一覧です
        (名称で引けるように並べています)。questions.jsonの出題・解説、または規則書「公式ハンドシグナル」の
        見出しと同じ内容を再編集したもので、新しい未確認情報は加えていません。
      </div>
      <div class="mistake-list">${cardsHtml}</div>
      <div class="result-actions">
        <button class="btn btn-ghost" id="btn-back-home">ホームへ戻る</button>
      </div>
    `;

    document.getElementById("btn-back-home").addEventListener("click", renderHome);
    window.scrollTo({ top: 0, behavior: "auto" });
  }

  function buildFoulQuestion(foul, pool) {
    const direction = Math.random() < 0.5 ? "toDesc" : "toName";
    const others = shuffle(pool.filter(f => f.id !== foul.id)).slice(0, FOUL_CHOICE_COUNT - 1);
    const choiceFouls = shuffle([foul, ...others]);
    const correctIndex = choiceFouls.findIndex(f => f.id === foul.id);
    return { foul, direction, choiceFouls, correctIndex };
  }

  function startFoulQuiz() {
    if (!Array.isArray(FOULS) || FOULS.length < FOUL_CHOICE_COUNT) return;
    stopTimer();
    const queue = shuffle(FOULS).map(f => buildFoulQuestion(f, FOULS));
    foulState = { queue, index: 0, correctCount: 0, mistakes: [] };
    state.screen = "foulQuiz";
    renderFoulQuestion();
  }

  function renderFoulQuestion() {
    const item = foulState.queue[foulState.index];
    const total = foulState.queue.length;
    const pct = Math.round((foulState.index / total) * 100);

    let questionText, choicesHtml;
    if (item.direction === "toDesc") {
      questionText = `「${escapeHtml(item.foul.name)}」の説明として正しいものはどれか。`;
      choicesHtml = item.choiceFouls.map((f, i) => `
        <button class="choice-btn" data-index="${i}">
          <span class="letter">${PRACTICE_LETTERS[i]}</span>
          <span>${escapeHtml(f.description)}</span>
        </button>
      `).join("");
    } else {
      questionText = `次の説明にあたる反則の名称として正しいものはどれか。<br>「${escapeHtml(item.foul.description)}」`;
      choicesHtml = item.choiceFouls.map((f, i) => `
        <button class="choice-btn" data-index="${i}">
          <span class="letter">${PRACTICE_LETTERS[i]}</span>
          <span>${escapeHtml(f.name)}</span>
        </button>
      `).join("");
    }

    APP.innerHTML = `
      <div class="quiz-topbar">
        <span>反則クイズ｜問 ${foulState.index + 1} / ${total}</span>
        <span class="quiz-progress-track"><span class="quiz-progress-fill" style="width:${pct}%"></span></span>
      </div>
      <div class="q-card">
        <span class="q-cat-tag">プレー・反則</span>
        <p class="q-text">${questionText}</p>
        <div class="choices" id="choices">${choicesHtml}</div>
        <div id="explanation-slot"></div>
      </div>
      <div class="quiz-nav">
        <button class="btn btn-ghost" id="btn-quit">中断してホームへ</button>
        <button class="btn btn-primary hidden" id="btn-next">${foulState.index + 1 < total ? "次の問題へ" : "結果を見る"}</button>
      </div>
    `;

    document.getElementById("btn-quit").addEventListener("click", renderHome);
    document.querySelectorAll("#choices > button").forEach(btn => {
      btn.addEventListener("click", () => onChooseFoul(parseInt(btn.dataset.index, 10)));
    });
    window.scrollTo({ top: 0, behavior: "auto" });
  }

  function onChooseFoul(chosenIndex) {
    const item = foulState.queue[foulState.index];
    const correct = chosenIndex === item.correctIndex;
    const buttons = document.querySelectorAll("#choices > button");

    buttons.forEach((btn, i) => {
      btn.disabled = true;
      if (i === item.correctIndex) btn.classList.add("correct");
      else if (i === chosenIndex) btn.classList.add("incorrect");
    });

    if (correct) {
      foulState.correctCount += 1;
    } else {
      foulState.mistakes.push(item.foul);
    }

    document.getElementById("explanation-slot").innerHTML = `
      <div class="explanation ${correct ? "" : "wrong-tone"}">
        <strong>${correct ? "正解です。" : "不正解。"}</strong>
        「${escapeHtml(item.foul.name)}」: ${escapeHtml(item.foul.description)}
      </div>
    `;

    document.getElementById("btn-next").classList.remove("hidden");
    document.getElementById("btn-next").onclick = () => {
      if (foulState.index + 1 < foulState.queue.length) {
        foulState.index += 1;
        renderFoulQuestion();
      } else {
        finishFoulRound();
      }
    };
  }

  function finishFoulRound() {
    state.screen = "foulResult";
    const total = foulState.queue.length;
    const correctCount = foulState.correctCount;
    const pct = total ? Math.round((correctCount / total) * 100) : 0;
    saveFoulBest(correctCount, total);

    const mistakeHtml = foulState.mistakes.length === 0
      ? `<p style="color:var(--muted)">間違えた反則はありませんでした。お見事です。</p>`
      : foulState.mistakes.map(f => `
          <div class="mistake-item">
            <p class="mi-q">${escapeHtml(f.name)}</p>
            <p style="color:var(--ink);font-weight:500;font-size:13px;">${escapeHtml(f.description)}</p>
          </div>
        `).join("");

    APP.innerHTML = `
      <div class="result-board">
        <div class="result-score">${correctCount}<span> / ${total} 問正解</span></div>
        <p class="result-sub">正答率 ${pct}%</p>
      </div>

      <p class="section-title">間違えた反則(${foulState.mistakes.length}件)</p>
      <div class="mistake-list">${mistakeHtml}</div>

      <div class="result-actions">
        <button class="btn btn-primary" id="btn-foul-retry">もう一度挑戦する</button>
        <button class="btn btn-ghost" id="btn-back-list">反則一覧を見る</button>
        <button class="btn btn-ghost" id="btn-back-home">ホームへ戻る</button>
      </div>
    `;

    document.getElementById("btn-back-home").addEventListener("click", renderHome);
    document.getElementById("btn-back-list").addEventListener("click", renderFoulList);
    document.getElementById("btn-foul-retry").addEventListener("click", startFoulQuiz);
    window.scrollTo({ top: 0, behavior: "auto" });
  }

  // ---------------- 試合の流れ(MODE 07) ----------------
  // 小学生の試合に合わせた読み物。ウォームアップ・インターバルなど大会ごとに
  // 変わる値は flow.json の settings に定義し、本文中の {id} をその値に置き換えて
  // 表示する。値は画面上部の「この大会の設定」で書き換えられ、端末のブラウザ
  // (localStorage)に保存される。大会名をつけて複数保存し、呼び出すこともできる。
  function loadFlowStore() {
    try {
      const o = JSON.parse(localStorage.getItem(STORAGE_FLOW_SETTINGS)) || {};
      return { current: o.current || {}, presets: o.presets || {} };
    } catch (e) {
      return { current: {}, presets: {} };
    }
  }
  function saveFlowStore(store) {
    try {
      localStorage.setItem(STORAGE_FLOW_SETTINGS, JSON.stringify(store));
    } catch (e) {
      /* 保存できなくても画面の表示は続ける */
    }
  }
  function flowValues(store) {
    const vals = {};
    (FLOW.settings || []).forEach(s => {
      vals[s.id] = Object.prototype.hasOwnProperty.call(store.current, s.id)
        ? String(store.current[s.id])
        : (s.default || "");
    });
    return vals;
  }
  // 本文をエスケープしたうえで {id} を設定値に置き換える。未設定は【要設定】。
  function flowFill(text, vals) {
    return escapeHtml(text).replace(/\{(\w+)\}/g, (m, id) => {
      if (!Object.prototype.hasOwnProperty.call(vals, id)) return m;
      const v = vals[id].trim();
      return v
        ? `<span class="flow-var">${escapeHtml(v)}</span>`
        : `<span class="flow-var unset">【要設定】</span>`;
    });
  }

  function flowStepHtml(st, vals) {
    const keyChip = st.key
      ? `<span class="flow-key">${flowFill(st.key, vals)}</span>`
      : "";
    const note = st.note
      ? `<p class="flow-note">${flowFill(st.note, vals)}</p>`
      : "";
    const whistle = st.whistle
      ? `<p class="flow-whistle"><span class="flow-whistle-tag">笛</span>${flowFill(st.whistle, vals)}</p>`
      : "";
    const proc = (st.procedure && st.procedure.length)
      ? `<ol class="flow-proc">${st.procedure.map(t => `<li>${flowFill(t, vals)}</li>`).join("")}</ol>`
      : "";
    const detail = st.detail
      ? `<p class="flow-detail">${flowFill(st.detail, vals)}</p>`
      : "";
    return `<li class="flow-step">
      <div class="flow-step-head">
        <p class="flow-step-title">${flowFill(st.title, vals)}</p>
        ${keyChip}
      </div>
      <p class="flow-who">${escapeHtml(st.who)}</p>
      ${whistle}
      ${detail}
      ${proc}
      ${note}
    </li>`;
  }

  // 試合前の公式練習タブ: トス→公式ウォームアップ→整列・あいさつ→笛の早見を
  // 時系列で並べ、この大会の設定値(招集・練習・あいさつ)を先頭に出す。
  function flowPracticeHtml(vals) {
    const ids = ["s103", "s104", "s108"];
    const steps = ids.map(id => {
      for (const ph of FLOW.phases) {
        const st = (ph.steps || []).find(x => x.id === id);
        if (st) return flowStepHtml(st, vals);
      }
      return "";
    }).join("");
    const settingIds = ["callTime", "warmup", "greeting"];
    const nums = settingIds.filter(id => (FLOW.settings || []).some(x => x.id === id)).map(id => {
      const set = FLOW.settings.find(x => x.id === id);
      return `<li><span class="flow-key">${flowFill("{" + id + "}", vals)}</span>${escapeHtml(set.label)}</li>`;
    }).join("");
    const wh = (FLOW.whistles || []).find(w => /公式練習/.test(w.moment));
    const whHtml = wh ? `
      <p class="section-title">この場面の笛</p>
      <ul class="flow-wh-list"><li class="flow-wh-item">
        <p class="flow-wh-moment"><span class="flow-whistle-tag">笛</span>${flowFill(wh.moment, vals)}</p>
        <p class="flow-who">${flowFill(wh.who, vals)}</p>
        <p class="flow-detail">${flowFill(wh.how, vals)}</p>
      </li></ul>` : "";
    return `
      <p class="section-title">この大会の公式練習まわりの設定</p>
      <ul class="flow-numbers">${nums}</ul>
      <p class="flow-phase-lead">未設定の項目は「大会の設定」タブで入力できます。</p>
      <p class="section-title">トス → 公式練習 → 整列・あいさつ</p>
      <ol class="flow-steps">${steps}</ol>
      ${whHtml}`;
  }

  function flowContentHtml(vals) {
    const phasesHtml = FLOW.phases.map((ph, i) => {
      const steps = (ph.steps || []).map(st => {
        return flowStepHtml(st, vals);
      }).join("");

      return `<section class="flow-phase">
        <div class="flow-phase-head">
          <span class="flow-phase-num">${i + 1}</span>
          <h3>${escapeHtml(ph.title)}</h3>
        </div>
        <p class="flow-phase-lead">${escapeHtml(ph.lead)}</p>
        <ol class="flow-steps">${steps}</ol>
      </section>`;
    }).join("");

    // 数値だけを先に一覧できる早見表。本文を読まなくても、ここだけ見れば
    // その大会の数字を確認できる。
    const numbersHtml = FLOW.phases.flatMap(ph =>
      (ph.steps || []).filter(st => st.key).map(st =>
        `<li><span class="flow-key">${flowFill(st.key, vals)}</span>${flowFill(st.title, vals)}</li>`)
    ).join("");

    // 笛を吹くタイミングの早見表(いつ・だれが・どう吹くか)
    const whistlesHtml = (FLOW.whistles || []).map(w => `
      <li class="flow-wh-item">
        <p class="flow-wh-moment"><span class="flow-whistle-tag">笛</span>${flowFill(w.moment, vals)}</p>
        <p class="flow-who">${flowFill(w.who, vals)}</p>
        <p class="flow-detail">${flowFill(w.how, vals)}</p>
      </li>`).join("");
    const whistlesBlock = whistlesHtml
      ? `<p class="section-title">笛を吹くタイミングの早見表</p>
         <ul class="flow-wh-list">${whistlesHtml}</ul>
         ${FLOW.whistlesNote ? `<p class="flow-wh-note">${flowFill(FLOW.whistlesNote, vals)}</p>` : ""}`
      : "";

    return `
      ${whistlesBlock}
      <p class="section-title">数値・タイミングの早見表</p>
      <ul class="flow-numbers">${numbersHtml}</ul>
      <div class="flow-list">${phasesHtml}</div>`;
  }

  function renderFlow() {
    state.screen = "flow";
    const store = loadFlowStore();

    const groups = [];
    (FLOW.settings || []).forEach(s => {
      let g = groups.find(x => x.name === s.group);
      if (!g) { g = { name: s.group, items: [] }; groups.push(g); }
      g.items.push(s);
    });
    const settingsHtml = groups.map(g => `
      <fieldset class="flow-set-group">
        <legend>${escapeHtml(g.name)}</legend>
        ${g.items.map(s => `
          <label class="flow-set-row">
            <span class="flow-set-label">${escapeHtml(s.label)}</span>
            <input type="text" class="flow-set-input" data-id="${escapeHtml(s.id)}"
              value="${escapeHtml(flowValues(store)[s.id])}"
              placeholder="${escapeHtml(s.hint || "")}">
          </label>`).join("")}
      </fieldset>`).join("");

    const presetNames = Object.keys(store.presets);
    const presetOptions = presetNames.length
      ? presetNames.map(n => `<option value="${escapeHtml(n)}">${escapeHtml(n)}</option>`).join("")
      : `<option value="">(保存した大会はありません)</option>`;

    APP.innerHTML = `
      <p class="section-title">試合の流れ(小学生の試合)</p>
      <details class="notice-banner">
        <summary>この画面の説明(タップで開く)</summary>
        審判から見た試合1件分の進行を、<strong>担当者</strong>と<strong>覚える数値</strong>つきで時系列に並べた読み物です。
        <strong>小学生の試合</strong>(コート16m×8m・ネット2.00m・選手交代12回・21点制で2セット先取、リベロなし)に合わせてあります。
        ウォームアップやインターバルなど<strong>大会ごとに違う時間は【要設定】</strong>と表示されます。
        下の「この大会の設定」に入力すると、本文と早見表に反映されます(入力した内容はこの端末に保存されます)。
        なお、筆記試験は一般6人制の値で出題されます(数値が違う項目には注記を付けています)。
      </details>

      <div class="home-tabs flow-tabs" role="tablist">
        <button type="button" class="home-tab" role="tab" data-ftab="view">試合の流れ</button>
        <button type="button" class="home-tab" role="tab" data-ftab="warmup">試合前の公式練習</button>
        <button type="button" class="home-tab" role="tab" data-ftab="set">大会の設定</button>
      </div>

      <div class="flow-settings home-pane" id="flow-settings" data-fpane="set">
        <p class="flow-settings-title">この大会の設定(入力すると「試合の流れ」に反映されます)</p>
        <div class="flow-settings-body">
          ${settingsHtml}
          <div class="flow-preset-bar">
            <button type="button" class="btn btn-primary" id="btn-flow-save">この設定を大会名で保存</button>
            <select id="flow-preset-select" aria-label="保存した大会">${presetOptions}</select>
            <button type="button" class="btn btn-ghost" id="btn-flow-load">呼び出す</button>
            <button type="button" class="btn btn-ghost" id="btn-flow-del">削除</button>
            <button type="button" class="btn btn-ghost" id="btn-flow-reset">初期値に戻す</button>
          </div>
          <p class="flow-set-msg" id="flow-set-msg" aria-live="polite"></p>
        </div>
      </div>

      <div id="flow-content" class="home-pane" data-fpane="view"></div>
      <div id="flow-warmup" class="home-pane" data-fpane="warmup"></div>

      <div class="result-actions">
        <button class="btn btn-ghost" id="btn-back-home">ホームへ戻る</button>
      </div>
    `;

    const refresh = () => {
      document.getElementById("flow-content").innerHTML = flowContentHtml(flowValues(store));
      document.getElementById("flow-warmup").innerHTML = flowPracticeHtml(flowValues(store));
    };
    const say = msg => { document.getElementById("flow-set-msg").textContent = msg; };
    refresh();
    const setFlowTab = tab => {
      state.flowTab = tab;
      document.querySelectorAll("[data-ftab]").forEach(b =>
        b.classList.toggle("active", b.dataset.ftab === tab));
      document.querySelectorAll("[data-fpane]").forEach(p => { p.hidden = p.dataset.fpane !== tab; });
    };
    document.querySelectorAll("[data-ftab]").forEach(b =>
      b.addEventListener("click", () => { setFlowTab(b.dataset.ftab); window.scrollTo({ top: 0, behavior: "auto" }); }));
    setFlowTab(state.flowTab === "set" || state.flowTab === "warmup" ? state.flowTab : "view");

    document.querySelectorAll(".flow-set-input").forEach(inp => {
      inp.addEventListener("input", () => {
        store.current[inp.dataset.id] = inp.value;
        saveFlowStore(store);
        refresh();
      });
    });

    document.getElementById("btn-flow-save").addEventListener("click", () => {
      const name = (store.current.tournament || "").trim();
      if (!name) { say("先に「大会名・メモ」を入力してください(保存名に使います)。"); return; }
      store.presets[name] = Object.assign({}, flowValues(store));
      saveFlowStore(store);
      renderFlow();
      document.getElementById("flow-set-msg").textContent = `「${name}」として保存しました。`;
    });
    document.getElementById("btn-flow-load").addEventListener("click", () => {
      const name = document.getElementById("flow-preset-select").value;
      if (!name || !store.presets[name]) { say("呼び出す大会を選んでください。"); return; }
      store.current = Object.assign({}, store.presets[name]);
      saveFlowStore(store);
      renderFlow();
      document.getElementById("flow-set-msg").textContent = `「${name}」の設定を呼び出しました。`;
    });
    document.getElementById("btn-flow-del").addEventListener("click", () => {
      const name = document.getElementById("flow-preset-select").value;
      if (!name || !store.presets[name]) { say("削除する大会を選んでください。"); return; }
      if (!window.confirm(`保存した「${name}」を削除しますか?`)) return;
      delete store.presets[name];
      saveFlowStore(store);
      renderFlow();
    });
    document.getElementById("btn-flow-reset").addEventListener("click", () => {
      if (!window.confirm("入力した設定をすべて初期値に戻しますか?(保存した大会は消えません)")) return;
      store.current = {};
      saveFlowStore(store);
      renderFlow();
    });
    document.getElementById("btn-back-home").addEventListener("click", renderHome);
    window.scrollTo({ top: 0, behavior: "auto" });
  }

  // ---------------- 施設・用具の解説(MODE 08) ----------------
  // 検索窓で項目を絞り込む読み物。検索はひらがな/カタカナ・全角/半角・大文字小文字を
  // 区別せず、スペースで区切った語はすべてを含む項目だけを残す(AND検索)。
  // 項目ごとに一般6人制(筆記試験)と小学生の値を並べて見せる。
  function normalizeForSearch(text) {
    return String(text || "")
      .normalize("NFKC")
      .toLowerCase()
      .replace(/[ァ-ヶ]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0x60));
  }

  function renderFacility() {
    state.screen = "facility";
    const cats = FACILITY.categories || [];
    const catName = id => (cats.find(c => c.id === id) || {}).name || "";
    const items = FACILITY.items.map(it => ({
      it,
      hay: normalizeForSearch([it.name, catName(it.cat), (it.keywords || []).join(" "),
        it.general, it.body].join(" ")),
    }));
    let activeCat = "";

    APP.innerHTML = `
      <p class="section-title">施設・用具の解説(${FACILITY.items.length}項目)</p>
      <div class="notice-banner">
        コート・ネット・ボール・ユニフォームなどの規格と注意点をまとめた解説です。
        値は<strong>一般6人制(筆記試験)</strong>のものです。
        <strong>「要確認」</strong>の項目は一般的な規格として載せたもので、規則書の規格図・大会要項で必ず確認してください。
      </div>
      <div class="fac-search">
        <input type="search" id="fac-q" class="fac-q" placeholder="調べたい言葉を入力(例: ネット 高さ / ボール / アンテナ)" autocomplete="off" aria-label="施設・用具を検索">
        <button type="button" class="btn btn-ghost" id="fac-clear">クリア</button>
      </div>
      <div class="cat-list fac-cats" id="fac-cats">
        <button type="button" class="cat-pill active" data-cat="">すべて</button>
        ${cats.map(c => `<button type="button" class="cat-pill" data-cat="${escapeHtml(c.id)}">${escapeHtml(c.name)}</button>`).join("")}
      </div>
      <p class="fac-count" id="fac-count" aria-live="polite"></p>
      <div class="mistake-list" id="fac-list"></div>
      <div class="result-actions">
        <button class="btn btn-ghost" id="btn-back-home">ホームへ戻る</button>
      </div>
    `;

    const listEl = document.getElementById("fac-list");
    const countEl = document.getElementById("fac-count");
    const qEl = document.getElementById("fac-q");

    function cardHtml(it) {
      const warn = it.verified === "checked" ? "" : `<span class="fac-warn">要確認</span>`;
      return `<div class="mistake-item fac-card">
        <p class="mi-q">${escapeHtml(it.name)} <span class="fac-cat">${escapeHtml(catName(it.cat))}</span>${warn}</p>
        <div class="fac-vals">
          <div class="fac-val"><p>${escapeHtml(it.general)}</p></div>
        </div>
        <p class="fac-body">${escapeHtml(it.body)}</p>
      </div>`;
    }

    function apply() {
      const terms = normalizeForSearch(qEl.value).split(/\s+/).filter(Boolean);
      const hits = items.filter(x =>
        (!activeCat || x.it.cat === activeCat) && terms.every(t => x.hay.indexOf(t) >= 0));
      countEl.textContent = hits.length === items.length
        ? `全${items.length}項目`
        : `${hits.length}件ヒット(全${items.length}項目中)`;
      listEl.innerHTML = hits.length
        ? hits.map(x => cardHtml(x.it)).join("")
        : `<p class="fac-empty">該当する項目がありません。別の言葉(例:「ネット」「ボール」「番号」)で試してください。</p>`;
    }

    qEl.addEventListener("input", apply);
    document.getElementById("fac-clear").addEventListener("click", () => {
      qEl.value = "";
      apply();
      qEl.focus();
    });
    document.querySelectorAll("#fac-cats .cat-pill").forEach(btn => {
      btn.addEventListener("click", () => {
        activeCat = btn.dataset.cat;
        document.querySelectorAll("#fac-cats .cat-pill").forEach(p =>
          p.classList.toggle("active", p === btn));
        apply();
      });
    });
    document.getElementById("btn-back-home").addEventListener("click", renderHome);
    apply();
    window.scrollTo({ top: 0, behavior: "auto" });
  }

  // ---------------- 「最新に更新」ボタン ----------------
  // GitHub Pages は index.html にもキャッシュを効かせるため、アプリを
  // 修正して push しても、しばらく古い画面が表示され続けることがある。
  // 利用者に「スーパーリロードしてください」と頼まずに済むよう、
  // ボタン1つで最新版に入れ替えられるようにする。
  //
  // やっていることは2つ。
  //  (1) いま読み込んでいるファイル(index.html / app.js / style.css /
  //      各JSON)を cache:"reload" で取り直す。これは必ずサーバーに
  //      問い合わせ、ブラウザのキャッシュも新しい内容で上書きされる。
  //  (2) URLに ?r=時刻 を付けて開き直す。(1)で index.html が新しく
  //      なっているので、新しい ?v= の付いた app.js / style.css が読まれる。
  function setupRefreshButton() {
    const btn = document.getElementById("btn-refresh");
    const status = document.getElementById("refresh-status");
    if (!btn) return;

    btn.addEventListener("click", () => {
      btn.disabled = true;
      if (status) status.textContent = "最新版を取得しています…";

      // いま実際に読み込んでいる app.js / style.css のURL(?v=付き)を
      // DOMから拾う。ファイル名を直書きすると、将来ファイルが増えたときに
      // 取り直し漏れが出るため。
      const urls = [
        "index.html",
        "questions.json",
        "signals.json",
        "fouls.json",
        "exam.json",
        "exam_figures.json",
        "flow.json",
        "facility.json",
      ];
      document.querySelectorAll("script[src], link[rel=stylesheet]").forEach(el => {
        const url = el.src || el.href;
        if (url && url.indexOf(location.origin) === 0) urls.push(url);
      });

      // 1つでも失敗しても開き直しには進む(オフラインなら開き直した先で
      // 改めてエラーになり、そのほうが状況が分かりやすい)。
      Promise.all(urls.map(url => fetch(url, { cache: "reload" }).catch(() => null)))
        .then(() => {
          location.replace(location.pathname + "?r=" + Date.now());
        });
    });
  }

  // ---------------- ホームへ戻るボタン(常時表示) ----------------
  // 各画面の「ホームへ戻る」は画面の一番下にしかなく、長い画面(試合の流れ・
  // 施設・用具など)では戻るのが大変なので、ホーム以外の画面では画面の端に
  // 固定のボタンを出す。表示の切り替えは state.screen の変更に連動させ、
  // 各画面の描画コードを触らずに済ませている。
  function setupFloatingHome() {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.id = "btn-float-home";
    btn.className = "float-home hidden";
    btn.textContent = "← 戻る(ホームへ)";
    btn.addEventListener("click", () => {
      stopTimer();
      renderHome();
    });
    document.body.appendChild(btn);

    // スマホの「戻る」操作やブラウザの戻るでも一つ前(ホーム)へ戻れるように、
    // ホーム→各画面の移動をブラウザ履歴に積む。履歴が積まれたままホームへ
    // 戻ると戻る操作が1回余計に必要になるため、その場合は履歴も1つ戻す。
    let screen = state.screen;
    let ignorePop = false;
    Object.defineProperty(state, "screen", {
      enumerable: true,
      get() { return screen; },
      set(v) {
        const prev = screen;
        screen = v;
        btn.classList.toggle("hidden", v === "home" || v === "loading");
        try {
          const inSub = !!(history.state && history.state.sub);
          if (v !== "home" && v !== "loading" && !inSub) {
            history.pushState({ sub: true }, "");
          } else if (v === "home" && prev !== "home" && inSub) {
            ignorePop = true;
            history.back();
          }
        } catch (e) { /* 履歴操作に失敗しても画面は動かす */ }
      },
    });
    window.addEventListener("popstate", () => {
      if (ignorePop) { ignorePop = false; return; }
      if (screen !== "home" && screen !== "loading") {
        stopTimer();
        renderHome();
      }
    });
  }

  // ---------------- 起動 ----------------
  document.addEventListener("DOMContentLoaded", () => {
    setupFloatingHome();
    setupRefreshButton();
    init();
  });
})();

// 模擬審査会の図をタップで全画面拡大(375px幅でも文字・空欄が読めるように)
(function () {
  function openFigZoom(fig) {
    const svg = fig.querySelector("svg");
    if (!svg) return;
    const ov = document.createElement("div");
    ov.className = "fig-zoom-overlay";
    ov.innerHTML = '<div class="fig-zoom-bar"><span>横にスクロール/ピンチで拡大できます</span>' +
      '<button type="button" class="fig-zoom-close">閉じる</button></div><div class="fig-zoom-body"></div>';
    ov.querySelector(".fig-zoom-body").appendChild(svg.cloneNode(true));
    const close = () => ov.remove();
    ov.querySelector(".fig-zoom-close").addEventListener("click", close);
    document.addEventListener("keydown", function esc(e) {
      if (e.key === "Escape") { close(); document.removeEventListener("keydown", esc); }
    });
    document.body.appendChild(ov);
  }
  document.addEventListener("click", function (e) {
    const fig = e.target.closest && e.target.closest(".exam-figure[data-zoom]");
    if (fig) openFigZoom(fig);
  });
  document.addEventListener("keydown", function (e) {
    if ((e.key === "Enter" || e.key === " ") && e.target.matches && e.target.matches(".exam-figure[data-zoom]")) {
      e.preventDefault(); openFigZoom(e.target);
    }
  });
})();
