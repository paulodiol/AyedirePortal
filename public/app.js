const state = { token: localStorage.getItem('tunog_token') };
const $ = (selector) => document.querySelector(selector);

async function getJson(url, options) {
  const response = await fetch(url, options);
  if (!response.ok) throw new Error(`Request failed: ${response.status}`);
  return response.json();
}

function formatDate(value) {
  if (!value) return '';
  return new Date(value).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function renderStories(posts, adverts) {
  const items = [...(posts || []).slice(0, 3)];
  if (!items.length && !(adverts || []).length) {
    $('#stories-grid').innerHTML = '<p class="loading">No stories have been published yet.</p>';
    return;
  }
  $('#stories-grid').innerHTML = items.map((post) => `
    <article class="story-card"><p class="eyebrow">FIELD NOTE</p><h3>${escapeHtml(post.title)}</h3>
    <p>${escapeHtml(post.summary || post.description || 'A new update from the public desk.')}</p>
    <div class="story-meta">${formatDate(post.created_at)} &middot; ${escapeHtml(post.author || 'Desk')}</div></article>`).join('');
  if (adverts?.length) {
    $('#stories-grid').insertAdjacentHTML('beforeend', `<article class="story-card"><p class="eyebrow">PUBLIC NOTICE</p><h3>${escapeHtml(adverts[0].title)}</h3><p>${escapeHtml(adverts[0].target_link ? 'Follow the published link for more information.' : 'A notice from the election information desk.')}</p><div class="story-meta">${formatDate(adverts[0].created_at)}</div></article>`);
  }
}

function renderNews(news) {
  if (!news?.length) { $('#news-list').innerHTML = '<p class="loading">No notices have been published yet.</p>'; return; }
  $('#news-list').innerHTML = news.slice(0, 5).map((item) => `<article class="notice"><time>${formatDate(item.created_at)}</time><div><h3>${escapeHtml(item.headline)}</h3><p>${escapeHtml(item.content || item.category || 'Public notice')}</p></div></article>`).join('');
  $('#ticker-text').textContent = news[0].headline;
  $('#ticker-date').textContent = formatDate(news[0].created_at);
}

function renderChat(messages) {
  const box = $('#chat-messages');
  if (!messages?.length) { box.innerHTML = '<p class="loading">No public messages yet. Start the conversation.</p>'; return; }
  box.innerHTML = messages.slice(-30).map((message) => `<div class="message"><strong>${escapeHtml(message.sender)}</strong>${escapeHtml(message.text)}<time>${formatDate(message.created_at)}</time></div>`).join('');
}

function escapeHtml(value) { return String(value ?? '').replace(/[&<>'"]/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[character]); }

async function loadDashboard() {
  try {
    const [posts, news, adverts, messages] = await Promise.all([
      getJson('/api/public/blogs').catch(() => []), getJson('/api/public/news').catch(() => []),
      getJson('/api/public/adverts').catch(() => []), getJson('/api/chat/messages').catch(() => [])
    ]);
    renderStories(posts, adverts); renderNews(news); renderChat(messages);
  } catch (error) { console.error(error); }
}

$('#chat-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const sender = $('#chat-sender').value.trim(); const text = $('#chat-text').value.trim();
  if (!sender || !text) return;
  const button = event.submitter; button.disabled = true;
  try {
    await getJson('/api/chat/messages', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sender, text }) });
    $('#chat-text').value = ''; await loadDashboard();
  } catch (error) { alert('Message could not be sent right now.'); } finally { button.disabled = false; }
});

$('#login-open').addEventListener('click', () => $('#login-dialog').showModal());
$('#login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    const result = await getJson('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: $('#login-username').value, password: $('#login-password').value }) });
    state.token = result.token; localStorage.setItem('tunog_token', state.token); $('#login-dialog').close(); $('#login-error').textContent = '';
    alert(`Signed in as ${result.username}. Admin publishing routes are now authorized.`);
  } catch (error) { $('#login-error').textContent = 'Sign in failed. Check your details and try again.'; }
});

loadDashboard();
