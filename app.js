/* EstetiCar's MVP - acesso real com Supabase.
   Requer config.js preenchido e supabase-setup.sql executado. */
(function () {
  const CFG = window.ESTETICAR_CONFIG || {};
  const configured = !!(CFG.supabaseUrl && CFG.supabaseUrl.indexOf('COLOQUE') !== 0 &&
                        CFG.supabaseAnonKey && CFG.supabaseAnonKey.indexOf('COLOQUE') !== 0);

  let sb = null;
  let session = null;
  let profile = null;
  let partner = null;
  let allRequests = [];
  let chatRequestId = null;

  const statusLabel = {
    novo: 'Novo',
    em_negociacao: 'Em negociação',
    confirmado: 'Confirmado',
    concluido: 'Concluído',
    cancelado: 'Cancelado'
  };

  const $ = function (id) { return document.getElementById(id); };
  const esc = function (v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  };
  const btn = function (fn, label, cls) {
    return '<button class="' + (cls || 'btn small secondary') + '" onclick="' + fn + '">' + label + '</button>';
  };
  const money = function (cents) {
    return cents == null ? '-' : 'R$ ' + (cents / 100).toFixed(2).replace('.', ',');
  };
  const dataFmt = function (d) {
    if (!d) return '-';
    const p = String(d).split('-');
    return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : String(d);
  };

  function Falha(msg) { this.message = msg; }
  function garantir() {
    if (!configured || !sb) throw new Falha('Configuração pendente: preencha config.js com a URL e a anon key do Supabase e rode supabase-setup.sql.');
    if (!session) throw new Falha('Entre com o link de e-mail para acessar esta área.');
  }
  function erro(e) {
    const m = e && e.message ? e.message : String(e);
    console.error(e);
    alert(m);
  }

  async function refreshSession() {
    if (!sb) return null;
    const r = await sb.auth.getSession();
    session = r.data.session || null;
    atualizarChip();
    return session;
  }

  function atualizarChip() {
    const box = $('authActions');
    if (!box) return;
    if (session) {
      const nome = profile && profile.name ? profile.name : 'Minha área';
      box.innerHTML = '<div class="user-chip" onclick="App.abrirArea()"><span class="dot"></span><span class="name">' + esc(nome) + '</span></div>' +
        btn('App.sair()', 'Sair');
    } else {
      box.innerHTML = btn('App.abrirLogin()', 'Entrar');
    }
  }

  async function carregarPedidos() {
    if (!profile) { allRequests = []; return; }
    const select = 'id,client_id,partner_id,service,request_date,request_time,car_model,notes,status,price_cents,created_at,' +
      'client:profiles(name,district,phone),partner:partners(name,district,whatsapp),' +
      'messages:request_messages(id,sender_id,body,created_at,sender:profiles(name))';

    let q = sb.from('service_requests').select(select);
    if (profile.role === 'parceiro') {
      if (!partner) { allRequests = []; return; }
      q = q.or('partner_id.eq.' + partner.id + ',and(partner_id.is.null,status.eq.novo)');
    } else {
      q = q.eq('client_id', session.user.id);
    }
    const r = await q.order('created_at', { ascending: false });
    if (r.error) throw r.error;
    allRequests = r.data || [];
  }

  async function carregarTudo() {
    if (!session) return;
    const pr = await sb.from('profiles').select('*').eq('id', session.user.id).maybeSingle();
    if (pr.error) throw pr.error;
    profile = pr.data || { id: session.user.id, role: 'cliente', name: 'Usuário' };

    if (profile.role === 'parceiro') {
      const pa = await sb.from('partners').select('*').eq('owner_id', session.user.id).maybeSingle();
      if (pa.error) throw pa.error;
      partner = pa.data || null;
    } else {
      partner = null;
    }
    preencherPerfil();
    await carregarPedidos();
    atualizarChip();
    renderAll();
  }

  function preencherPerfil() {
    if (!profile) return;
    if ($('pfName')) $('pfName').value = profile.name || '';
    if ($('pfPhone')) $('pfPhone').value = profile.phone || '';
    if ($('pfDistrict')) $('pfDistrict').value = profile.district || '';
    if ($('pfRole')) $('pfRole').value = profile.role || 'cliente';
  }

  function cardCliente(r) {
    const parceiro = r.partner ? r.partner.name : 'Aguardando parceiro';
    const actions = btn("App.abrirChat('" + r.id + "')", 'Conversar') +
      (r.status === 'novo' ? btn("App.cancelar('" + r.id + "')", 'Cancelar') : '');
    return '<div class="req-card">' +
      '<div class="req-top"><div class="req-title">' + esc(r.service) + '</div>' +
        '<span class="status-pill status-' + esc(r.status) + '">' + esc(statusLabel[r.status] || r.status) + '</span></div>' +
      '<div class="req-meta">' + esc(dataFmt(r.request_date)) + ' às ' + esc(r.request_time) + '<br>' +
        esc(r.car_model || 'Carro não informado') + '<br>' +
        (r.notes ? esc(r.notes) + '<br>' : '') +
        'Parceiro: ' + esc(parceiro) + '</div>' +
      '<div class="req-actions">' + actions + '</div></div>';
  }

  function cardAberta(r) {
    const c = r.client || {};
    return '<div class="req-card">' +
      '<div class="req-top"><div class="req-title">' + esc(r.service) + '</div>' +
        '<span class="status-pill status-novo">Novo</span></div>' +
      '<div class="req-meta">Cliente: ' + esc(c.name || 'Cliente') + (c.district ? ' · ' + esc(c.district) : '') + '<br>' +
        esc(dataFmt(r.request_date)) + ' às ' + esc(r.request_time) + '<br>' +
        esc(r.car_model || 'Carro não informado') + '<br>' +
        (r.notes ? esc(r.notes) : '') + '</div>' +
      '<div class="req-actions">' + btn("App.assumir('" + r.id + "')", 'Assumir demanda', 'btn small') + '</div></div>';
  }

  function cardParceiro(r) {
    const c = r.client || {};
    const preco = r.price_cents == null ? '' : (r.price_cents / 100).toFixed(2).replace('.', ',');
    let actions = btn("App.abrirChat('" + r.id + "')", 'Conversar');
    if (r.status === 'em_negociacao' || r.status === 'confirmado') {
      actions += btn("App.salvarPreco('" + r.id + "')", 'Salvar preço');
    }
    if (r.status === 'em_negociacao') {
      actions += btn("App.confirmar('" + r.id + "')", 'Confirmar', 'btn small');
    }
    if (r.status === 'confirmado') {
      actions += btn("App.concluir('" + r.id + "')", 'Concluir', 'btn small');
    }
    return '<div class="req-card">' +
      '<div class="req-top"><div class="req-title">' + esc(r.service) + '</div>' +
        '<span class="status-pill status-' + esc(r.status) + '">' + esc(statusLabel[r.status] || r.status) + '</span></div>' +
      '<div class="req-meta">Cliente: ' + esc(c.name || 'Cliente') + (c.phone ? ' · ' + esc(c.phone) : '') + '<br>' +
        esc(dataFmt(r.request_date)) + ' às ' + esc(r.request_time) + '<br>' +
        esc(r.car_model || 'Carro não informado') + '<br>' +
        (r.notes ? esc(r.notes) + '<br>' : '') +
        'Valor: ' + money(r.price_cents) + '</div>' +
      '<div class="price-row"><span class="muted" style="font-size:.85rem">R$</span>' +
        '<input id="price-' + r.id + '" class="input" inputmode="decimal" placeholder="0,00" value="' + esc(preco) + '" /></div>' +
      '<div class="req-actions">' + actions + '</div></div>';
  }

  function renderRequests() {
    const vazio = '<div class="empty">Nada por aqui ainda.</div>';
    if (profile && profile.role === 'cliente') {
      $('clienteRequests').innerHTML = allRequests.length ? allRequests.map(cardCliente).join('') : vazio;
      $('openRequests').innerHTML = vazio;
      $('myRequests').innerHTML = vazio;
      return;
    }
    $('clienteRequests').innerHTML = vazio;
    const abertas = allRequests.filter(function (r) { return !r.partner_id && r.status === 'novo'; });
    const minhas = allRequests.filter(function (r) { return partner && r.partner_id === partner.id; });
    $('openRequests').innerHTML = abertas.length ? abertas.map(cardAberta).join('') : '<div class="empty">Nenhuma demanda aberta no momento.</div>';
    $('myRequests').innerHTML = minhas.length ? minhas.map(cardParceiro).join('') : '<div class="empty">Assuma uma demanda para começar a negociar.</div>';
  }

  function renderAll() {
    const user = $('appUser');
    const aviso = $('appAviso');
    if (!user || !aviso) return;
    if (!session) {
      user.style.display = 'none';
      aviso.style.display = 'block';
      aviso.textContent = 'Entre com o link de e-mail para acompanhar pedidos e negociar demandas.';
      return;
    }
    aviso.style.display = 'none';
    user.style.display = 'block';
    $('clienteArea').style.display = profile.role === 'cliente' ? 'block' : 'none';
    $('parceiroArea').style.display = profile.role === 'parceiro' ? 'block' : 'none';
    if (profile.role === 'parceiro') {
      $('partnerOnboard').style.display = partner ? 'none' : 'block';
      $('partnerDash').style.display = partner ? 'block' : 'none';
    }
    renderRequests();
  }

  function renderMessages() {
    const r = allRequests.find(function (x) { return x.id === chatRequestId; });
    if (!r) return;
    const msgs = (r.messages || []).slice().sort(function (a, b) {
      return String(a.created_at).localeCompare(String(b.created_at));
    });
    $('chatTitle').textContent = r.service;
    $('chatSub').textContent = statusLabel[r.status] || r.status;
    $('chatList').innerHTML = msgs.length ? msgs.map(function (m) {
      const eu = session && m.sender_id === session.user.id;
      const nome = m.sender && m.sender.name ? m.sender.name : 'Participante';
      const hora = m.created_at ? new Date(m.created_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '';
      return '<div class="msg' + (eu ? ' me' : '') + '">' + esc(m.body) + '<small>' + esc(nome) + ' · ' + esc(hora) + '</small></div>';
    }).join('') : '<div class="empty">Nenhuma mensagem ainda. Combine horário e valor por aqui.</div>';
  }

  const App = {
    async abrirArea() {
      try {
        garantir();
        if (typeof go === 'function') go('app');
        if (!session) await refreshSession();
        if (!session) { App.abrirLogin(); return; }
        await carregarTudo();
      } catch (e) { erro(e); }
    },

    abrirLogin() { $('loginMsg').className = 'success-box'; $('loginMsg').textContent = ''; $('loginModal').classList.add('show'); },
    fecharLogin() { $('loginModal').classList.remove('show'); },
    fecharChat() { $('chatModal').classList.remove('show'); chatRequestId = null; },

    async enviarLogin() {
      try {
        garantir();
        const email = $('loginEmail').value.trim();
        if (!email) { alert('Informe seu e-mail.'); return; }
        const redirect = location.href.split('#')[0].split('?')[0];
        const r = await sb.auth.signInWithOtp({
          email: email,
          options: {
            emailRedirectTo: redirect,
            data: {
              name: $('loginName').value.trim(),
              phone: $('loginPhone').value.trim(),
              role: $('loginRole').value
            }
          }
        });
        if (r.error) throw r.error;
        $('loginMsg').className = 'success-box show';
        $('loginMsg').innerHTML = '✅ Link enviado! Abra o e-mail no mesmo dispositivo e clique em <strong>confirmar acesso</strong>.';
      } catch (e) { erro(e); }
    },

    async sair() {
      try {
        if (sb) await sb.auth.signOut();
        session = null; profile = null; partner = null; allRequests = [];
        atualizarChip(); renderAll();
        if (typeof go === 'function') go('home');
      } catch (e) { erro(e); }
    },

    async salvarPerfil() {
      try {
        garantir();
        const patch = {
          name: $('pfName').value.trim() || 'Usuário',
          phone: $('pfPhone').value.trim(),
          district: $('pfDistrict').value.trim(),
          role: $('pfRole').value
        };
        const r = await sb.from('profiles').update(patch).eq('id', session.user.id);
        if (r.error) throw r.error;
        profile = Object.assign({}, profile, patch);
        await carregarTudo();
        alert('Perfil salvo.');
      } catch (e) { erro(e); }
    },

    async criarParceiro() {
      try {
        garantir();
        const nome = $('pbName').value.trim();
        if (!nome) { alert('Informe o nome da estética.'); return; }
        const r = await sb.from('partners').insert([{
          owner_id: session.user.id,
          name: nome,
          district: $('pbDistrict').value.trim(),
          whatsapp: $('pbWhatsapp').value.trim(),
          category: $('pbCategory').value,
          active: true
        }]);
        if (r.error) throw r.error;
        await carregarTudo();
        alert('Estética cadastrada.');
      } catch (e) { erro(e); }
    },

    async criarPedido() {
      try {
        garantir();
        const date = $('reqDate').value;
        if (!date) { alert('Escolha a data.'); return; }
        const r = await sb.from('service_requests').insert([{
          client_id: session.user.id,
          service: $('reqService').value,
          request_date: date,
          request_time: $('reqTime').value,
          car_model: $('reqCar').value.trim(),
          notes: $('reqNotes').value.trim(),
          status: 'novo'
        }]);
        if (r.error) throw r.error;
        $('reqCar').value = ''; $('reqNotes').value = '';
        await carregarTudo();
        alert('Solicitação enviada. Os parceiros já podem vê-la em Demandas abertas.');
      } catch (e) { erro(e); }
    },

    async assumir(id) {
      try {
        garantir();
        if (!partner) { alert('Cadastre sua estética primeiro.'); return; }
        const r = await sb.from('service_requests')
          .update({ partner_id: partner.id, status: 'em_negociacao' })
          .eq('id', id);
        if (r.error) throw r.error;
        await carregarTudo();
      } catch (e) { erro(e); }
    },

    async salvarPreco(id) {
      try {
        garantir();
        const raw = ($('price-' + id).value || '').replace(/\./g, '').replace(',', '.');
        const n = parseFloat(raw);
        const cents = isNaN(n) ? null : Math.round(n * 100);
        const r = await sb.from('service_requests').update({ price_cents: cents }).eq('id', id);
        if (r.error) throw r.error;
        await carregarTudo();
        alert('Preço salvo.');
      } catch (e) { erro(e); }
    },

    async confirmar(id) {
      try {
        await App.salvarPreco(id);
        const r = await sb.from('service_requests').update({ status: 'confirmado' }).eq('id', id);
        if (r.error) throw r.error;
        await carregarTudo();
      } catch (e) { erro(e); }
    },

    async concluir(id) {
      try {
        garantir();
        const r = await sb.from('service_requests').update({ status: 'concluido' }).eq('id', id);
        if (r.error) throw r.error;
        await carregarTudo();
      } catch (e) { erro(e); }
    },

    async cancelar(id) {
      try {
        garantir();
        const r = await sb.from('service_requests').update({ status: 'cancelado' }).eq('id', id);
        if (r.error) throw r.error;
        await carregarTudo();
      } catch (e) { erro(e); }
    },

    abrirChat(id) {
      try {
        garantir();
        chatRequestId = id;
        $('chatInput').value = '';
        renderMessages();
        $('chatModal').classList.add('show');
      } catch (e) { erro(e); }
    },

    async enviarMsg() {
      try {
        garantir();
        const body = $('chatInput').value.trim();
        if (!body || !chatRequestId) return;
        const r = await sb.from('request_messages').insert([{
          request_id: chatRequestId,
          sender_id: session.user.id,
          body: body
        }]);
        if (r.error) throw r.error;
        $('chatInput').value = '';
        await carregarPedidos();
        renderAll();
        renderMessages();
      } catch (e) { erro(e); }
    },

    async recarregar() {
      try { garantir(); await carregarTudo(); } catch (e) { erro(e); }
    }
  };

  window.App = App;

  async function init() {
    if (!window.supabase || !configured) {
      console.warn('Supabase não configurado. O protótipo demo continua funcionando.');
      return;
    }
    sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
    });
    await refreshSession();
    if (session) { try { await carregarTudo(); } catch (e) { console.error(e); } }
    sb.auth.onAuthStateChange(async function (_event, s) {
      session = s || null;
      if (!session) { profile = null; partner = null; allRequests = []; }
      atualizarChip();
      if (session) { try { await carregarTudo(); } catch (e) { console.error(e); } }
      else renderAll();
    });
  }

  init();
})();
