import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import {
  getFirestore,
  collection,
  doc,
  setDoc,
  updateDoc,
  deleteDoc,
  getDoc,
  onSnapshot
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

// =========================================================================
// PEGA AQUÍ TU CONFIGURACIÓN DE FIREBASE (Project Settings -> Your apps)
// =========================================================================
const FIREBASE_CONFIG = {
  apiKey: "AIzaSyCUv2f8Faz220vftJLFp7HPqCuW0oqmcHg",
  authDomain: "quejuegoahora-bd6a9.firebaseapp.com",
  projectId: "quejuegoahora-bd6a9",
  storageBucket: "quejuegoahora-bd6a9.firebasestorage.app",
  messagingSenderId: "1028129351771",
  appId: "1:1028129351771:web:39e131f8752045029b377e",
};

const isConfigured = FIREBASE_CONFIG.apiKey && FIREBASE_CONFIG.apiKey !== 'TU_API_KEY';
if (!isConfigured) {
  document.getElementById('config-warning').classList.remove('hidden');
}

const app = initializeApp(FIREBASE_CONFIG);
const auth = getAuth(app);
const db = getFirestore(app);
const provider = new GoogleAuthProvider();

// Estado global
let currentUser = null;
let gamesMap = new Map();
let unsubscribeGames = null;
let steamFetchedGames = [];
let savedSteamId = '';

// Elementos DOM
const $ = (id) => document.getElementById(id);

// --- Navegación de pestañas ---
document.querySelectorAll('.tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((b) => b.classList.remove('active'));
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
    btn.classList.add('active');
    $(`tab-${btn.dataset.tab}`).classList.add('active');
  });
});

// --- Autenticación ---
$('btn-login').addEventListener('click', async () => {
  if (!isConfigured) return alert('Primero configura FIREBASE_CONFIG en app.js.');
  try {
    await signInWithPopup(auth, provider);
  } catch (err) {
    alert('Error al iniciar sesión: ' + err.message);
  }
});

$('btn-logout').addEventListener('click', () => signOut(auth));

onAuthStateChanged(auth, async (user) => {
  if (unsubscribeGames) {
    unsubscribeGames();
    unsubscribeGames = null;
  }

  if (!user) {
    currentUser = null;
    gamesMap.clear();
    $('app-shell').classList.add('hidden');
    $('auth-screen').classList.remove('hidden');
    return;
  }

  currentUser = user;
  $('auth-screen').classList.add('hidden');
  $('app-shell').classList.remove('hidden');
  $('user-badge').textContent = user.displayName || user.email;

  // Cargar SteamID guardado del perfil si existe
  const profileSnap = await getDoc(doc(db, 'users', user.uid));
  if (profileSnap.exists() && profileSnap.data().steamId) {
    savedSteamId = profileSnap.data().steamId;
    $('inp-steam-id').value = savedSteamId;
  }

  // Escuchar cambios en tiempo real de los juegos del usuario
  const gamesCol = collection(db, 'users', user.uid, 'games');
  unsubscribeGames = onSnapshot(gamesCol, (snapshot) => {
    gamesMap.clear();
    snapshot.forEach((docSnap) => {
      gamesMap.set(docSnap.id, { id: docSnap.id, ...docSnap.data() });
    });
    renderAll();
  });
});

// --- Cálculos de Nota, Horas y Ranking ---
function getEffectiveScore(game, source) {
  if (typeof game.customScore === 'number') {
    return { value: game.customScore, label: 'Manual' };
  }
  if (source === 'metacritic') {
    if (typeof game.metacritic === 'number') return { value: game.metacritic, label: 'MC' };
    if (typeof game.rawgUser === 'number') return { value: game.rawgUser, label: 'RAWG (resp.)' };
    return { value: 0, label: 'Sin nota' };
  } else {
    if (typeof game.rawgUser === 'number') return { value: game.rawgUser, label: 'RAWG' };
    if (typeof game.metacritic === 'number') return { value: game.metacritic, label: 'MC (resp.)' };
    return { value: 0, label: 'Sin nota' };
  }
}

function getEffectiveHours(game, durationMode) {
  if (typeof game.customHours === 'number' && game.customHours > 0) {
    return game.customHours;
  }
  if (durationMode === 'extra') {
    return game.hltbExtra || game.hltbMain || null;
  }
  return game.hltbMain || game.hltbExtra || null;
}

function computeEfficiency(score, hours, formula) {
  if (!hours || hours <= 0 || !score || score <= 0) return 0;
  if (formula === 'classic') {
    return score / hours;
  }
  // Suavizada: (Nota/10)^2 / sqrt(Horas + 4)
  return Math.pow(score / 10, 2) / Math.sqrt(hours + 4);
}

// --- Renderizado Principal ---
function renderAll() {
  const all = Array.from(gamesMap.values());
  const backlog = all.filter((g) => g.status === 'backlog');
  const playing = all.filter((g) => g.status === 'playing');
  const completed = all.filter((g) => g.status === 'completed');

  $('count-backlog').textContent = backlog.length;
  $('count-playing').textContent = playing.length;
  $('count-completed').textContent = completed.length;

  renderBacklog(backlog);
  renderPlaying(playing);
  renderHistory(all);
}

function renderBacklog(backlogGames) {
  const scoreSource = $('sel-score-source').value;
  const formula = $('sel-formula').value;
  const durationMode = $('sel-duration').value;
  const search = $('inp-search-backlog').value.trim().toLowerCase();
  const hideNoHours = $('chk-hide-no-hours').checked;

  const enriched = backlogGames
    .filter((g) => !search || g.title.toLowerCase().includes(search))
    .map((g) => {
      const scoreObj = getEffectiveScore(g, scoreSource);
      const hours = getEffectiveHours(g, durationMode);
      const eff = computeEfficiency(scoreObj.value, hours, formula);
      return { ...g, _score: scoreObj, _hours: hours, _eff: eff };
    })
    .filter((g) => !hideNoHours || (g._hours && g._hours > 0))
    .sort((a, b) => b._eff - a._eff);

  const container = $('backlog-list');
  if (enriched.length === 0) {
    container.innerHTML = `<div class="card"><p class="muted">No hay juegos pendientes que coincidan. Ve a <strong>+ Importar / Añadir</strong> para traer tu biblioteca.</p></div>`;
    return;
  }

  container.innerHTML = enriched
    .map((g, idx) => {
      const hoursBadge = g._hours
        ? `<span class="tag">${g._hours} h</span>`
        : `<span class="tag tag-warn">Sin duración</span> <a class="hltb-link" href="${g.hltbSearchUrl || `https://howlongtobeat.com/?q=${encodeURIComponent(g.title)}`}" target="_blank" rel="noopener">Ver en HLTB ↗</a>`;

      return `
        <div class="game-row">
          <div class="rank-num ${idx < 3 ? 'top' : ''}">#${idx + 1}</div>
          <img class="game-cover" src="${g.coverUrl || ''}" alt="" loading="lazy" />
          <div class="game-info">
            <h4>${escapeHtml(g.title)}</h4>
            <div class="game-meta">
              <span class="tag">${escapeHtml(g.platform || 'PC')}</span>
              <span class="tag">Nota: <strong>${g._score.value || '—'}</strong> (${g._score.label})</span>
              ${hoursBadge}
            </div>
          </div>
          <div class="efficiency-box">
            <div class="efficiency-val">${g._eff > 0 ? g._eff.toFixed(2) : '—'}</div>
            <div class="efficiency-sub">índice</div>
          </div>
          <div class="row-actions">
            <button class="btn btn-secondary btn-sm" data-action="edit" data-id="${g.id}" title="Editar nota/horas">✎</button>
            <button class="btn btn-primary btn-sm" data-action="start" data-id="${g.id}">▶ Jugar</button>
            <button class="btn btn-ghost btn-sm" data-action="delete" data-id="${g.id}" title="Eliminar">✕</button>
          </div>
        </div>
      `;
    })
    .join('');
}

function renderPlaying(playingGames) {
  const container = $('playing-list');
  if (playingGames.length === 0) {
    container.innerHTML = `<div class="card"><p class="muted">No tienes ningún juego activo ahora mismo. Elige uno desde <strong>Pendientes</strong>.</p></div>`;
    return;
  }

  container.innerHTML = playingGames
    .map(
      (g) => `
      <div class="playing-card">
        <img class="playing-banner" src="${g.coverUrl || ''}" alt="" />
        <div class="playing-body">
          <div>
            <h4>${escapeHtml(g.title)}</h4>
            <div class="game-meta" style="margin-top:4px;">
              <span class="tag">${escapeHtml(g.platform || 'PC')}</span>
              <span class="tag">Jugado: <strong>${g.hoursPlayed || 0} h</strong></span>
              ${g.hltbMain ? `<span class="tag">HLTB: ${g.hltbMain} h</span>` : ''}
            </div>
          </div>

          <div class="form-field" style="margin-bottom:0;">
            <label>Dónde lo dejé / Notas de partida</label>
            <textarea rows="3" data-checkpoint-id="${g.id}" placeholder="Misión actual, controles, qué hacer en la próxima sesión...">${escapeHtml(g.checkpointNote || '')}</textarea>
          </div>

          <div class="playing-footer">
            <button class="btn btn-secondary btn-sm" data-action="save-note" data-id="${g.id}">Guardar nota</button>
            <button class="btn btn-secondary btn-sm" data-action="edit" data-id="${g.id}">✎ Horas</button>
            <button class="btn btn-success btn-sm" data-action="complete" data-id="${g.id}">✓ Completado</button>
            <button class="btn btn-danger btn-sm" data-action="drop" data-id="${g.id}">✕ Descartar (3h)</button>
          </div>
        </div>
      </div>
    `
    )
    .join('');
}

function renderHistory(allGames) {
  const filterStatus = $('sel-history-status').value;
  const filterYear = $('sel-history-year').value;

  const completedAll = allGames.filter((g) => g.status === 'completed');
  const years = new Set();
  completedAll.forEach((g) => {
    if (g.completedAt) years.add(g.completedAt.slice(0, 4));
  });

  const yearSelect = $('sel-history-year');
  const currentOptions = Array.from(yearSelect.options).map((o) => o.value);
  Array.from(years)
    .sort((a, b) => b.localeCompare(a))
    .forEach((y) => {
      if (!currentOptions.includes(y)) {
        const opt = document.createElement('option');
        opt.value = y;
        opt.textContent = y;
        yearSelect.appendChild(opt);
      }
    });

  const targetList = allGames
    .filter((g) => g.status === filterStatus)
    .filter((g) => filterYear === 'all' || (g.completedAt && g.completedAt.startsWith(filterYear)))
    .sort((a, b) => (b.completedAt || '').localeCompare(a.completedAt || ''));

  // Estadísticas sobre completados del filtro de año actual
  const completedFiltered = completedAll.filter(
    (g) => filterYear === 'all' || (g.completedAt && g.completedAt.startsWith(filterYear))
  );
  const totalHours = completedFiltered.reduce((acc, g) => acc + (Number(g.hoursPlayed) || 0), 0);
  const rated = completedFiltered.filter((g) => typeof g.personalScore === 'number');
  const avgPersonal = rated.length
    ? (rated.reduce((acc, g) => acc + g.personalScore, 0) / rated.length).toFixed(1)
    : '—';

  $('history-stats').innerHTML = `
    <div class="stat-card">
      <div class="stat-label">Juegos completados ${filterYear === 'all' ? '(Total)' : `(${filterYear})`}</div>
      <div class="stat-value">${completedFiltered.length}</div>
    </div>
    <div class="stat-card">
      <div class="stat-label">Horas dedicadas</div>
      <div class="stat-value">${Math.round(totalHours * 10) / 10} h</div>
    </div>
    <div class="stat-card">
      <div class="stat-label">Tu nota media</div>
      <div class="stat-value">${avgPersonal} / 10</div>
    </div>
  `;

  const container = $('history-list');
  if (targetList.length === 0) {
    container.innerHTML = `<div class="card"><p class="muted">Aún no hay juegos en esta sección.</p></div>`;
    return;
  }

  container.innerHTML = targetList
    .map((g) => {
      const publicScore = getEffectiveScore(g, 'metacritic').value;
      return `
        <div class="history-card">
          <img class="history-cover" src="${g.coverUrl || ''}" alt="" />
          <div>
            <h4>${escapeHtml(g.title)}</h4>
            <div class="game-meta" style="margin-top:4px;">
              <span class="tag">Fecha: <strong>${g.completedAt || 'Sin fecha'}</strong></span>
              <span class="tag">Dedicadas: <strong>${g.hoursPlayed || 0} h</strong></span>
              ${typeof g.personalScore === 'number' ? `<span class="tag">Tu nota: <strong>${g.personalScore}/10</strong></span>` : ''}
              ${publicScore ? `<span class="tag">Pública: ${publicScore}/100</span>` : ''}
            </div>
            ${g.reviewNote ? `<div class="review-box">${escapeHtml(g.reviewNote)}</div>` : ''}
          </div>
          <div class="row-actions">
            <button class="btn btn-secondary btn-sm" data-action="edit-finish" data-id="${g.id}">✎ Editar</button>
            <button class="btn btn-ghost btn-sm" data-action="back-to-backlog" data-id="${g.id}" title="Devolver a pendientes">↩</button>
          </div>
        </div>
      `;
    })
    .join('');
}

// --- Listeners de filtros ---
['sel-score-source', 'sel-formula', 'sel-duration', 'chk-hide-no-hours'].forEach((id) => {
  $(id).addEventListener('change', renderAll);
});
$('inp-search-backlog').addEventListener('input', renderAll);
['sel-history-status', 'sel-history-year'].forEach((id) => {
  $(id).addEventListener('change', renderAll);
});

// --- Delegación de acciones en tarjetas ---
document.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-action]');
  if (!btn || !currentUser) return;

  const action = btn.dataset.action;
  const id = btn.dataset.id;
  const game = gamesMap.get(id);
  if (!game) return;

  const ref = doc(db, 'users', currentUser.uid, 'games', id);

  if (action === 'start') {
    await updateDoc(ref, { status: 'playing' });
  } else if (action === 'back-to-backlog') {
    await updateDoc(ref, { status: 'backlog' });
  } else if (action === 'delete') {
    if (confirm(`¿Eliminar "${game.title}" de tu lista?`)) {
      await deleteDoc(ref);
    }
  } else if (action === 'save-note') {
    const textarea = document.querySelector(`textarea[data-checkpoint-id="${id}"]`);
    await updateDoc(ref, { checkpointNote: textarea ? textarea.value : '' });
    btn.textContent = 'Guardado ✓';
    setTimeout(() => (btn.textContent = 'Guardar nota'), 1500);
  } else if (action === 'edit') {
    $('edit-game-id').value = id;
    $('edit-modal-title').textContent = `Editar: ${game.title}`;
    $('edit-custom-score').value = typeof game.customScore === 'number' ? game.customScore : '';
    $('edit-custom-hours').value = typeof game.customHours === 'number' ? game.customHours : '';
    $('edit-hours-played').value = game.hoursPlayed || 0;
    $('modal-edit').classList.remove('hidden');
  } else if (action === 'complete' || action === 'drop' || action === 'edit-finish') {
    const targetStatus =
      action === 'complete' ? 'completed' : action === 'drop' ? 'dropped' : game.status;
    $('finish-game-id').value = id;
    $('finish-target-status').value = targetStatus;
    $('finish-modal-title').textContent =
      targetStatus === 'completed' ? `Completar: ${game.title}` : `Descartar: ${game.title}`;
    $('finish-date').value = game.completedAt || new Date().toISOString().slice(0, 10);
    $('finish-hours').value = game.hoursPlayed || 0;
    $('finish-score').value = typeof game.personalScore === 'number' ? game.personalScore : '';
    $('finish-review').value = game.reviewNote || '';
    $('modal-finish').classList.remove('hidden');
  }
});

// --- Modales ---
$('btn-cancel-edit').addEventListener('click', () => $('modal-edit').classList.add('hidden'));
$('btn-save-edit').addEventListener('click', async () => {
  const id = $('edit-game-id').value;
  const rawScore = $('edit-custom-score').value.trim();
  const rawHours = $('edit-custom-hours').value.trim();
  const rawPlayed = $('edit-hours-played').value.trim();

  await updateDoc(doc(db, 'users', currentUser.uid, 'games', id), {
    customScore: rawScore === '' ? null : Number(rawScore),
    customHours: rawHours === '' ? null : Number(rawHours),
    hoursPlayed: rawPlayed === '' ? 0 : Number(rawPlayed)
  });
  $('modal-edit').classList.add('hidden');
});

$('btn-cancel-finish').addEventListener('click', () => $('modal-finish').classList.add('hidden'));
$('btn-confirm-finish').addEventListener('click', async () => {
  const id = $('finish-game-id').value;
  const status = $('finish-target-status').value;
  const rawScore = $('finish-score').value.trim();

  await updateDoc(doc(db, 'users', currentUser.uid, 'games', id), {
    status,
    completedAt: $('finish-date').value || new Date().toISOString().slice(0, 10),
    hoursPlayed: Number($('finish-hours').value) || 0,
    personalScore: rawScore === '' ? null : Number(rawScore),
    reviewNote: $('finish-review').value.trim()
  });
  $('modal-finish').classList.add('hidden');
});

// --- Importación desde Steam ---
$('btn-fetch-steam').addEventListener('click', async () => {
  const steamInput = $('inp-steam-id').value.trim();
  if (!steamInput) return;

  $('steam-feedback').textContent = 'Consultando biblioteca de Steam...';
  $('steam-selector').classList.add('hidden');

  try {
    const res = await fetch(`/api/steam?steamId=${encodeURIComponent(steamInput)}`);
    const data = await res.json();
    if (!res.ok) {
      $('steam-feedback').textContent = data.error || 'Error cargando Steam.';
      return;
    }

    steamFetchedGames = data.games;
    savedSteamId = data.steamId64;
    await setDoc(doc(db, 'users', currentUser.uid), { steamId: savedSteamId }, { merge: true });

    $('steam-feedback').textContent = `${steamFetchedGames.length} juegos encontrados en Steam.`;
    renderSteamChecklist();
    $('steam-selector').classList.remove('hidden');
  } catch (err) {
    $('steam-feedback').textContent = 'Error de red: ' + err.message;
  }
});

function renderSteamChecklist() {
  const filter = $('inp-steam-filter').value.trim().toLowerCase();
  const list = $('steam-games-checklist');

  list.innerHTML = steamFetchedGames
    .filter((g) => !filter || g.title.toLowerCase().includes(filter))
    .map((g) => {
      const alreadyExists = gamesMap.has(`steam_${g.appId}`);
      return `
        <div class="check-item">
          <label>
            <input type="checkbox" class="steam-chk" value="${g.appId}" ${alreadyExists ? 'disabled' : ''} />
            <span>${escapeHtml(g.title)} ${alreadyExists ? '<em class="muted">(ya añadido)</em>' : ''}</span>
          </label>
          <span class="muted">${g.hoursPlayed} h</span>
        </div>
      `;
    })
    .join('');
}

$('inp-steam-filter').addEventListener('input', renderSteamChecklist);

$('btn-steam-select-unplayed').addEventListener('click', () => {
  document.querySelectorAll('.steam-chk:not(:disabled)').forEach((chk) => {
    const appId = Number(chk.value);
    const game = steamFetchedGames.find((g) => g.appId === appId);
    chk.checked = Boolean(game && game.hoursPlayed < 2);
  });
});

$('btn-steam-select-none').addEventListener('click', () => {
  document.querySelectorAll('.steam-chk').forEach((chk) => (chk.checked = false));
});

$('btn-import-steam-selected').addEventListener('click', async () => {
  const selectedIds = Array.from(document.querySelectorAll('.steam-chk:checked')).map((c) =>
    Number(c.value)
  );
  if (selectedIds.length === 0) return alert('Marca al menos un juego.');

  const queue = steamFetchedGames
    .filter((g) => selectedIds.includes(g.appId))
    .map((g) => ({
      docId: `steam_${g.appId}`,
      title: g.title,
      platform: 'Steam',
      steamAppId: g.appId,
      hoursPlayed: g.hoursPlayed,
      fallbackCover: g.coverUrl
    }));

  await runBatchImport(queue);
  renderSteamChecklist();
});

// --- Sincronizar horas de Steam para juegos en curso ---
$('btn-sync-steam-hours').addEventListener('click', async () => {
  if (!savedSteamId) {
    return alert('Primero conecta tu perfil de Steam en la pestaña "+ Importar / Añadir".');
  }
  const btn = $('btn-sync-steam-hours');
  btn.disabled = true;
  btn.textContent = 'Sincronizando...';

  try {
    const res = await fetch(`/api/steam?steamId=${encodeURIComponent(savedSteamId)}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);

    const hoursByAppId = new Map(data.games.map((g) => [g.appId, g.hoursPlayed]));
    let updated = 0;

    for (const game of gamesMap.values()) {
      if (game.steamAppId && hoursByAppId.has(game.steamAppId)) {
        const latestHours = hoursByAppId.get(game.steamAppId);
        if (latestHours !== game.hoursPlayed) {
          await updateDoc(doc(db, 'users', currentUser.uid, 'games', game.id), {
            hoursPlayed: latestHours
          });
          updated++;
        }
      }
    }
    alert(`Sincronización completada (${updated} juegos actualizados).`);
  } catch (err) {
    alert('Error sincronizando horas: ' + err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = '↻ Sincronizar horas de Steam';
  }
});

// --- Añadir juego suelto o lista (GG.deals / CSV / Texto) ---
$('btn-add-single').addEventListener('click', async () => {
  const title = $('inp-single-game').value.trim();
  const platform = $('sel-single-platform').value;
  if (!title) return;

  $('inp-single-game').value = '';
  await runBatchImport([
    {
      docId: slugify(title),
      title,
      platform,
      steamAppId: null,
      hoursPlayed: 0,
      fallbackCover: null
    }
  ]);
});

$('btn-import-bulk').addEventListener('click', async () => {
  const raw = $('txt-bulk-list').value.trim();
  if (!raw) return;

  const titles = parseBulkTitles(raw);
  if (titles.length === 0) return;

  $('txt-bulk-list').value = '';
  const queue = titles.map((title) => ({
    docId: slugify(title),
    title,
    platform: 'Lista / GG.deals',
    steamAppId: null,
    hoursPlayed: 0,
    fallbackCover: null
  }));

  await runBatchImport(queue);
});

function parseBulkTitles(rawText) {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  return lines
    .map((line) => {
      // Si es CSV con comas o punto y coma, coger la primera columna limpia
      if (line.includes(';') || line.includes(',')) {
        const sep = line.includes(';') ? ';' : ',';
        const firstCol = line.split(sep)[0].replace(/^["']|["']$/g, '').trim();
        return firstCol;
      }
      return line;
    })
    .filter((t) => t && !/^(title|name|game|juego|título)$/i.test(t));
}

async function runBatchImport(queue) {
  const box = $('import-progress-box');
  const label = $('import-progress-label');
  const count = $('import-progress-count');
  const fill = $('import-progress-fill');

  box.classList.remove('hidden');

  for (let i = 0; i < queue.length; i++) {
    const item = queue[i];
    label.textContent = `Buscando nota y horas: ${item.title}`;
    count.textContent = `${i + 1} / ${queue.length}`;
    fill.style.width = `${Math.round(((i + 1) / queue.length) * 100)}%`;

    let meta = {};
    try {
      const res = await fetch('/api/enrich', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: item.title, steamAppId: item.steamAppId })
      });
      if (res.ok) meta = await res.json();
    } catch {
      // Continuar con valores por defecto si falla el enriquecimiento
    }

    await setDoc(
      doc(db, 'users', currentUser.uid, 'games', item.docId),
      {
        title: item.title,
        platform: item.platform,
        steamAppId: item.steamAppId || null,
        coverUrl: meta.coverUrl || item.fallbackCover || null,
        metacritic: meta.metacritic ?? null,
        rawgUser: meta.rawgUser ?? null,
        hltbMain: meta.hltbMain ?? null,
        hltbExtra: meta.hltbExtra ?? null,
        hltbSearchUrl: meta.hltbSearchUrl || null,
        customScore: null,
        customHours: null,
        status: 'backlog',
        hoursPlayed: item.hoursPlayed || 0,
        completedAt: null,
        personalScore: null,
        checkpointNote: '',
        reviewNote: '',
        addedAt: new Date().toISOString()
      },
      { merge: true }
    );
  }

  label.textContent = 'Importación completada.';
  setTimeout(() => box.classList.add('hidden'), 2500);
}

// --- Utilidades ---
function slugify(str) {
  return (
    'game_' +
    str
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
  );
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}