/* app.js */
function configurarLocalforageMultiOS() {
    if (typeof localforage === 'undefined') return false;
    try {
        localforage.config({ name: 'MultiOSProDB', storeName: 'app_data', description: 'Armazenamento offline robusto' });
        return true;
    } catch (e) {
        console.warn('Não foi possível configurar o armazenamento local:', e);
        return false;
    }
}

let promessaRecuperacaoLocalforage = null;
function carregarScriptRecuperacao(src, teste, timeoutMs = 8000) {
    if (teste()) return Promise.resolve(true);
    return new Promise(resolve => {
        const script = document.createElement('script');
        let terminou = false;
        const finalizar = ok => {
            if (terminou) return;
            terminou = true;
            clearTimeout(timer);
            try { script.remove(); } catch (_) {}
            resolve(Boolean(ok && teste()));
        };
        script.src = src;
        script.async = false;
        script.onload = () => finalizar(true);
        script.onerror = () => finalizar(false);
        const timer = setTimeout(() => finalizar(false), timeoutMs);
        (document.head || document.documentElement).appendChild(script);
    });
}

async function garantirLocalforageDisponivel() {
    if (configurarLocalforageMultiOS()) return true;
    if (promessaRecuperacaoLocalforage) return promessaRecuperacaoLocalforage;
    promessaRecuperacaoLocalforage = (async () => {
        // URL sem ?v é deliberada: se uma versão antiga ainda controla a página,
        // ela consegue servir a biblioteca estática do próprio cache em vez de devolver 503.
        const ok = await carregarScriptRecuperacao('./vendor/localforage.min.js', () => typeof localforage !== 'undefined');
        if (!ok) return false;
        return configurarLocalforageMultiOS();
    })();
    try { return await promessaRecuperacaoLocalforage; }
    finally { promessaRecuperacaoLocalforage = null; }
}

if (!configurarLocalforageMultiOS()) console.warn('Aviso: localforage indisponível na primeira carga; recuperação automática será tentada.');

// === SISTEMA INTELIGENTE DE PEÇAS ===
// v73: separa catálogo oficial (somente leitura), peças aprendidas e aliases locais.
// A chave antiga banco_pecas_inteligente é mantida como espelho de compatibilidade e NÃO é apagada.
let bancoPecas = [];
let bancoPecasOficiais = [];
let bancoPecasAprendidas = [];
let bancoPecasAliases = [];
let pecasPorCodigo = new Map();
let pecasPorNome = new Map();

const PECAS_APRENDIDAS_KEY = 'banco_pecas_aprendidas_v73';
const PECAS_ALIASES_KEY = 'banco_pecas_alias_v73';
const PECAS_MIGRACAO_KEY = 'migracao_pecas_v73';

function normalizarListaPecasInterna(lista) {
    if (!Array.isArray(lista)) return [];
    const saida = [];
    const vistos = new Set();
    for (const item of lista) {
        const p = sanitizarPecaCompartilhada(item);
        if (!p) continue;
        const chave = `${chaveComparacaoPeca(p.c)}|${chaveComparacaoPeca(p.n)}`;
        if (vistos.has(chave)) continue;
        vistos.add(chave);
        saida.push(p);
    }
    return saida;
}

function atualizarBancoPecasUnificado() {
    bancoPecasOficiais = normalizarListaPecasInterna(typeof pecasDeFabrica !== 'undefined' ? pecasDeFabrica : []);
    bancoPecasAprendidas = normalizarListaPecasInterna(bancoPecasAprendidas);
    bancoPecasAliases = normalizarListaPecasInterna(bancoPecasAliases);
    bancoPecas = [...bancoPecasOficiais, ...bancoPecasAprendidas];
    reconstruirMapasBancoPecas();
    atualizarListasHTML();
}

async function persistirCamadasBancoPecas() {
    if (typeof localforage === 'undefined') return;
    await localforage.setItem(PECAS_APRENDIDAS_KEY, bancoPecasAprendidas);
    await localforage.setItem(PECAS_ALIASES_KEY, bancoPecasAliases);
    // Espelho para downgrade/recuperação: nenhuma versão antiga perde as peças aprendidas.
    await localforage.setItem('banco_pecas_inteligente', [...bancoPecasOficiais, ...bancoPecasAprendidas, ...bancoPecasAliases]);
}

async function migrarBancoPecasV73() {
    if (typeof localforage === 'undefined') return;
    const oficiais = normalizarListaPecasInterna(typeof pecasDeFabrica !== 'undefined' ? pecasDeFabrica : []);
    const oficiaisCodigo = new Map(oficiais.map(p => [chaveComparacaoPeca(p.c), p]));

    const aprendidasNovas = normalizarListaPecasInterna(await localforage.getItem(PECAS_APRENDIDAS_KEY));
    const aliasesNovos = normalizarListaPecasInterna(await localforage.getItem(PECAS_ALIASES_KEY));
    let aprendidas = [...aprendidasNovas];
    let aliases = [...aliasesNovos];

    const migrado = await localforage.getItem(PECAS_MIGRACAO_KEY);
    if (!migrado) {
        const legadoOriginal = await localforage.getItem('banco_pecas_inteligente');
        const legado = normalizarListaPecasInterna(legadoOriginal);
        if (Array.isArray(legadoOriginal) && !await localforage.getItem('banco_pecas_inteligente_backup_pre_v73')) {
            await localforage.setItem('banco_pecas_inteligente_backup_pre_v73', legadoOriginal);
        }
        const chavesAprendidas = new Set(aprendidas.map(p => `${chaveComparacaoPeca(p.c)}|${chaveComparacaoPeca(p.n)}`));
        const chavesAlias = new Set(aliases.map(p => `${chaveComparacaoPeca(p.c)}|${chaveComparacaoPeca(p.n)}`));

        for (const peca of legado) {
            const kc = chaveComparacaoPeca(peca.c);
            const kn = chaveComparacaoPeca(peca.n);
            const oficial = oficiaisCodigo.get(kc);
            if (oficial) {
                if (chaveComparacaoPeca(oficial.n) !== kn) {
                    const ka = `${kc}|${kn}`;
                    if (!chavesAlias.has(ka)) { aliases.push(peca); chavesAlias.add(ka); }
                }
                continue;
            }
            const kp = `${kc}|${kn}`;
            if (!chavesAprendidas.has(kp)) { aprendidas.push(peca); chavesAprendidas.add(kp); }
        }

        await localforage.setItem(PECAS_APRENDIDAS_KEY, aprendidas);
        await localforage.setItem(PECAS_ALIASES_KEY, aliases);
        await localforage.setItem(PECAS_MIGRACAO_KEY, { concluidaEm: new Date().toISOString(), legadoPreservado: true });
    }

    bancoPecasAprendidas = aprendidas;
    bancoPecasAliases = aliases;
}

async function iniciarBancoPecas() {
    try {
        if (typeof localforage !== 'undefined') await migrarBancoPecasV73();
    } catch (e) {
        console.warn('Falha na migração do banco de peças; catálogo antigo foi preservado:', e);
        try {
            const legado = typeof localforage !== 'undefined' ? await localforage.getItem('banco_pecas_inteligente') : null;
            bancoPecasAprendidas = normalizarListaPecasInterna(legado);
        } catch (_) { bancoPecasAprendidas = []; }
    }
    atualizarBancoPecasUnificado();
}

function atualizarListasHTML() {
    const dlCodigos = document.getElementById('dbCodigosPecas'); const dlNomes = document.getElementById('dbNomesPecas');
    if(!dlCodigos || !dlNomes) return;
    dlCodigos.replaceChildren(); dlNomes.replaceChildren();
    const fragCodigos = document.createDocumentFragment(); const fragNomes = document.createDocumentFragment();
    const codigosVistos = new Set(); const nomesVistos = new Set();
    bancoPecas.forEach(peca => {
        const kc = chaveComparacaoPeca(peca.c); const kn = chaveComparacaoPeca(peca.n);
        if (!codigosVistos.has(kc)) {
            const optCodigo = document.createElement('option'); optCodigo.value = String(peca.c || ''); optCodigo.textContent = String(peca.n || ''); fragCodigos.appendChild(optCodigo); codigosVistos.add(kc);
        }
        if (!nomesVistos.has(kn)) {
            const optNome = document.createElement('option'); optNome.value = String(peca.n || ''); optNome.textContent = String(peca.c || ''); fragNomes.appendChild(optNome); nomesVistos.add(kn);
        }
    });
    bancoPecasAliases.forEach(peca => {
        const kn = chaveComparacaoPeca(peca.n);
        if (!nomesVistos.has(kn)) {
            const optNome = document.createElement('option'); optNome.value = String(peca.n || ''); optNome.textContent = String(peca.c || ''); fragNomes.appendChild(optNome); nomesVistos.add(kn);
        }
    });
    dlCodigos.appendChild(fragCodigos); dlNomes.appendChild(fragNomes);
}

function autoPreencherPeca(input, tipo) {
    const row = input.closest('.peca-row-item'); if (!row) return;
    const inputNome = row.querySelector('.n'); const inputCod = row.querySelector('.c');
    if (tipo === 'codigo' && input.value) {
        const p = pecasPorCodigo.get(chaveComparacaoPeca(input.value));
        if (p && !inputNome.value) inputNome.value = p.n;
    } else if (tipo === 'nome' && input.value) {
        const p = pecasPorNome.get(chaveComparacaoPeca(input.value));
        if (p && !inputCod.value) inputCod.value = p.c;
    }
}

async function aprenderPecasDaOS() {
    if (typeof localforage === 'undefined') return;
    const oficiaisCodigo = new Map(bancoPecasOficiais.map(p => [chaveComparacaoPeca(p.c), p]));
    const aprendidasCodigo = new Map(bancoPecasAprendidas.map((p, i) => [chaveComparacaoPeca(p.c), { p, i }]));
    const nomesConhecidos = new Set([...bancoPecasOficiais, ...bancoPecasAprendidas].map(p => chaveComparacaoPeca(p.n)));
    const aliasesChave = new Set(bancoPecasAliases.map(p => `${chaveComparacaoPeca(p.c)}|${chaveComparacaoPeca(p.n)}`));
    let alterou = false;

    document.querySelectorAll('.peca-row-item').forEach(row => {
        const n = row.querySelector('.n')?.value.trim(); const c = row.querySelector('.c')?.value.trim();
        if (!n || !c) return;
        const kc = chaveComparacaoPeca(c); const kn = chaveComparacaoPeca(n);
        const oficial = oficiaisCodigo.get(kc);
        if (oficial) {
            if (chaveComparacaoPeca(oficial.n) !== kn) {
                const ka = `${kc}|${kn}`;
                if (!aliasesChave.has(ka)) { bancoPecasAliases.push({ c: oficial.c, n }); aliasesChave.add(ka); alterou = true; }
            }
            return;
        }

        const aprendida = aprendidasCodigo.get(kc);
        if (aprendida) {
            if (chaveComparacaoPeca(aprendida.p.n) !== kn && !nomesConhecidos.has(kn)) {
                nomesConhecidos.delete(chaveComparacaoPeca(aprendida.p.n));
                bancoPecasAprendidas[aprendida.i] = { c, n };
                nomesConhecidos.add(kn); alterou = true;
            }
            return;
        }

        if (nomesConhecidos.has(kn)) return;
        const nova = { c, n };
        bancoPecasAprendidas.push(nova); aprendidasCodigo.set(kc, { p: nova, i: bancoPecasAprendidas.length - 1 }); nomesConhecidos.add(kn); alterou = true;
    });

    if (alterou) {
        atualizarBancoPecasUnificado();
        await persistirCamadasBancoPecas();
    }
}

// === COMPARTILHAMENTO DO BANCO DE PEÇAS (v52+) ===
// Exporta/mescla apenas peças. Não altera histórico, O.S., banco de horas ou demais dados.
function chaveComparacaoPeca(valor) {
    return String(valor || '').trim().toLocaleUpperCase('pt-BR');
}

function sanitizarPecaCompartilhada(peca) {
    if (!peca || typeof peca !== 'object') return null;
    const c = String(peca.c ?? peca.codigo ?? '').trim();
    const n = String(peca.n ?? peca.nome ?? '').trim();
    if (!c || !n || c.length > 25 || n.length > 200) return null;
    return { c, n };
}

function normalizarArquivoBancoPecas(dados) {
    let lista = null;
    if (Array.isArray(dados)) lista = dados;
    else if (dados && typeof dados === 'object' && Array.isArray(dados.pecas)) lista = dados.pecas;
    if (!lista) return null;

    const normalizadas = [];
    const codigosNoArquivo = new Set();
    const nomesNoArquivo = new Set();

    for (const item of lista) {
        const peca = sanitizarPecaCompartilhada(item);
        if (!peca) continue;
        const kc = chaveComparacaoPeca(peca.c);
        const kn = chaveComparacaoPeca(peca.n);
        if (codigosNoArquivo.has(kc) || nomesNoArquivo.has(kn)) continue;
        codigosNoArquivo.add(kc);
        nomesNoArquivo.add(kn);
        normalizadas.push(peca);
    }
    return normalizadas;
}

function reconstruirMapasBancoPecas() {
    pecasPorCodigo.clear();
    pecasPorNome.clear();
    bancoPecasOficiais.forEach(p => {
        pecasPorCodigo.set(chaveComparacaoPeca(p.c), p);
        pecasPorNome.set(chaveComparacaoPeca(p.n), p);
    });
    bancoPecasAprendidas.forEach(p => {
        const kc = chaveComparacaoPeca(p.c), kn = chaveComparacaoPeca(p.n);
        if (!pecasPorCodigo.has(kc)) pecasPorCodigo.set(kc, p);
        if (!pecasPorNome.has(kn)) pecasPorNome.set(kn, p);
    });
    bancoPecasAliases.forEach(p => {
        const kn = chaveComparacaoPeca(p.n);
        if (!pecasPorNome.has(kn)) {
            const oficial = pecasPorCodigo.get(chaveComparacaoPeca(p.c));
            pecasPorNome.set(kn, oficial || p);
        }
    });
}

async function exportarBancoPecas() {
    try {
        if (!Array.isArray(bancoPecas) || bancoPecas.length === 0) await iniciarBancoPecas();
        const pecasValidas = bancoPecas.map(sanitizarPecaCompartilhada).filter(Boolean);
        const payload = {
            tipo: 'multi-os-banco-pecas',
            versaoFormato: 1,
            versaoApp: APP_VERSION,
            exportadoEm: new Date().toISOString(),
            total: pecasValidas.length,
            pecas: pecasValidas
        };

        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `Banco_Pecas_MultiOS_${dataLocalISO()}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        mostrarToast(`${pecasValidas.length} peças exportadas. O ficheiro já pode ser enviado a outro técnico.`);
    } catch (err) {
        console.error('Erro ao exportar banco de peças:', err);
        mostrarToast('Não foi possível exportar o banco de peças.', true);
    }
}

function importarBancoPecasJSON(event) {
    const input = event.target;
    const file = input.files && input.files[0];
    if (!file) return;

    if (file.size > 5 * 1024 * 1024) {
        mostrarToast('O ficheiro do banco de peças é demasiado grande.', true);
        input.value = '';
        return;
    }

    const reader = new FileReader();
    reader.onload = async function(e) {
        try {
            const importadas = normalizarArquivoBancoPecas(JSON.parse(e.target.result));
            if (!importadas || importadas.length === 0) throw new Error('Nenhuma peça válida');
            if (!Array.isArray(bancoPecas) || bancoPecas.length === 0) await iniciarBancoPecas();

            const oficiaisCodigo = new Map(bancoPecasOficiais.map(p => [chaveComparacaoPeca(p.c), p]));
            const aprendidasCodigo = new Map(bancoPecasAprendidas.map(p => [chaveComparacaoPeca(p.c), p]));
            const nomesConhecidos = new Map([...bancoPecasOficiais, ...bancoPecasAprendidas].map(p => [chaveComparacaoPeca(p.n), p]));
            const aliasChaves = new Set(bancoPecasAliases.map(p => `${chaveComparacaoPeca(p.c)}|${chaveComparacaoPeca(p.n)}`));

            let adicionadas = 0, duplicadas = 0, conflitos = 0, aliases = 0;
            for (const peca of importadas) {
                const kc = chaveComparacaoPeca(peca.c), kn = chaveComparacaoPeca(peca.n);
                const oficial = oficiaisCodigo.get(kc);
                if (oficial) {
                    if (chaveComparacaoPeca(oficial.n) === kn) duplicadas++;
                    else {
                        const ka = `${kc}|${kn}`;
                        if (!aliasChaves.has(ka)) { bancoPecasAliases.push({ c: oficial.c, n: peca.n }); aliasChaves.add(ka); aliases++; }
                        else duplicadas++;
                    }
                    continue;
                }

                const porCodigo = aprendidasCodigo.get(kc);
                const porNome = nomesConhecidos.get(kn);
                if (porCodigo || porNome) {
                    const exato = porCodigo && chaveComparacaoPeca(porCodigo.n) === kn;
                    if (exato) duplicadas++; else conflitos++;
                    continue;
                }

                const nova = { c: peca.c, n: peca.n };
                bancoPecasAprendidas.push(nova);
                aprendidasCodigo.set(kc, nova); nomesConhecidos.set(kn, nova); adicionadas++;
            }

            if (adicionadas || aliases) {
                atualizarBancoPecasUnificado();
                await persistirCamadasBancoPecas();
            }

            const partes = [`${adicionadas} nova${adicionadas === 1 ? '' : 's'}`];
            if (aliases) partes.push(`${aliases} alias${aliases === 1 ? '' : 'es'} preservado${aliases === 1 ? '' : 's'}`);
            if (duplicadas) partes.push(`${duplicadas} já existente${duplicadas === 1 ? '' : 's'}`);
            if (conflitos) partes.push(`${conflitos} conflito${conflitos === 1 ? '' : 's'} mantido${conflitos === 1 ? '' : 's'} sem sobrescrever o catálogo oficial`);
            mostrarToast(`Banco de peças mesclado: ${partes.join(', ')}.`);
        } catch (err) {
            console.error('Erro ao importar banco de peças:', err);
            mostrarToast('Ficheiro de peças inválido. O banco atual não foi alterado.', true);
        } finally {
            input.value = '';
        }
    };
    reader.onerror = () => {
        mostrarToast('Não foi possível ler o ficheiro de peças.', true);
        input.value = '';
    };
    reader.readAsText(file);
}

// === CHECKLISTS DE MANUTENÇÃO PREVENTIVA (v54) ===
let checklistOSAtual = null;

function modelosChecklistDisponiveis() {
    return (window.MULTIOS_CHECKLISTS && typeof window.MULTIOS_CHECKLISTS === 'object') ? window.MULTIOS_CHECKLISTS : {};
}

function obterModeloChecklist(modeloId) {
    return modelosChecklistDisponiveis()[modeloId] || null;
}

function opcoesChecklistHtml(selecionado = '') {
    const modelos = modelosChecklistDisponiveis();
    let html = '<option value="">Sem checklist</option>';
    Object.entries(modelos).forEach(([id, modelo]) => {
        const selected = id === selecionado ? ' selected' : '';
        html += `<option value="${escapeHTML(id)}"${selected}>${escapeHTML(modelo.codigo)} - ${escapeHTML(modelo.nome)}</option>`;
    });
    return html;
}

function normalizarChecklistPersistido(checklist) {
    if (!checklist || typeof checklist !== 'object' || Array.isArray(checklist)) return null;
    const modeloId = String(checklist.modeloId || '').trim();
    const modelo = obterModeloChecklist(modeloId);
    if (!modelo) return null;
    const respostasEntrada = checklist.respostas && typeof checklist.respostas === 'object' && !Array.isArray(checklist.respostas) ? checklist.respostas : {};
    const respostas = {};
    modelo.grupos.forEach(grupo => grupo.itens.forEach(item => {
        const existeResposta = Object.prototype.hasOwnProperty.call(respostasEntrada, item.key);
        const r = respostasEntrada[item.key] || {};
        // v63: se uma versão nova acrescentar um item ao mesmo formulário,
        // o item recém-adicionado segue o padrão do app (VERIFICADO = OK).
        // Um item que o técnico deixou vazio manualmente continua vazio.
        const verificado = ['OK','NOK','NA'].includes(r.verificado) ? r.verificado : (existeResposta ? '' : 'OK');
        const substituido = ['OK','NOK','NA'].includes(r.substituido) ? r.substituido : '';
        const obs = String(r.obs || '').slice(0, 300);
        respostas[item.key] = { verificado, substituido, obs };
    }));
    const extras = {};
    (modelo.extrasInputs || []).forEach(campo => { extras[campo.key] = String(checklist.extras?.[campo.key] || '').slice(0, 160); });
    return { modeloId, respostas, extras };
}

function obterChecklistDoCampo(osId) {
    const el = document.getElementById(`checklistData_${osId}`);
    if (!el || !el.value) return null;
    try { return normalizarChecklistPersistido(JSON.parse(el.value)); } catch (e) { return null; }
}

function gravarChecklistNoCampo(osId, checklist) {
    const el = document.getElementById(`checklistData_${osId}`);
    if (!el) return;
    const normalizado = normalizarChecklistPersistido(checklist);
    el.value = normalizado ? JSON.stringify(normalizado) : '';
}

function totalItensChecklist(modelo) {
    return modelo ? modelo.grupos.reduce((total, grupo) => total + grupo.itens.length, 0) : 0;
}

function resumoProgressoChecklist(checklist) {
    const modelo = checklist ? obterModeloChecklist(checklist.modeloId) : null;
    if (!modelo || !checklist) return { total: 0, completos: 0, pendentes: 0, comNok: 0 };
    let completos = 0, comNok = 0;
    modelo.grupos.forEach(grupo => grupo.itens.forEach(item => {
        const r = checklist.respostas?.[item.key] || {};
        // v60: somente VERIFICADO é obrigatório. SUBSTITUÍDO é opcional.
        if (r.verificado) completos++;
        if (r.verificado === 'NOK' || r.substituido === 'NOK') comNok++;
    }));
    const total = totalItensChecklist(modelo);
    return { total, completos, pendentes: Math.max(total - completos, 0), comNok };
}

function atualizarResumoChecklistOS(osId) {
    const resumo = document.getElementById(`checklistResumo_${osId}`);
    const btn = document.getElementById(`btnAbrirChecklist_${osId}`);
    const select = document.getElementById(`checklistModelo_${osId}`);
    const checklist = obterChecklistDoCampo(osId);
    const modelo = checklist ? obterModeloChecklist(checklist.modeloId) : null;
    if (select) {
        select.value = modelo ? checklist.modeloId : '';
        select.dataset.modeloAnterior = modelo ? checklist.modeloId : '';
    }
    if (!resumo || !btn) return;
    if (!modelo) {
        resumo.textContent = 'Nenhum checklist selecionado.';
        resumo.className = 'text-xs text-gray-500 mt-2';
        btn.disabled = true;
        btn.classList.add('opacity-50', 'cursor-not-allowed');
        return;
    }
    const progresso = resumoProgressoChecklist(checklist);
    resumo.textContent = `${modelo.codigo} - ${progresso.completos}/${progresso.total} itens completos${progresso.comNok ? ` - ${progresso.comNok} com NOK` : ''}`;
    resumo.className = progresso.pendentes === 0 ? 'text-xs text-green-700 font-bold mt-2' : 'text-xs text-blue-700 font-bold mt-2';
    btn.disabled = false;
    btn.classList.remove('opacity-50', 'cursor-not-allowed');
}

function alterarModeloChecklist(osId) {
    const select = document.getElementById(`checklistModelo_${osId}`);
    if (!select) return;
    const novoModeloId = select.value;
    const atual = obterChecklistDoCampo(osId);
    const anteriorId = atual?.modeloId || select.dataset.modeloAnterior || '';
    if (novoModeloId === anteriorId) return;
    if (atual && anteriorId && novoModeloId !== anteriorId) {
        const prog = resumoProgressoChecklist(atual);
        const temConteudo = prog.completos > 0 || Object.values(atual.respostas || {}).some(r => r.obs);
        if (temConteudo && !confirm('Trocar o modelo apagará o preenchimento deste checklist. Deseja continuar?')) {
            select.value = anteriorId;
            return;
        }
    }
    if (!novoModeloId) {
        gravarChecklistNoCampo(osId, null);
    } else {
        const modelo = obterModeloChecklist(novoModeloId);
        if (!modelo) { select.value = anteriorId; return; }
        const respostas = {};
        modelo.grupos.forEach(grupo => grupo.itens.forEach(item => { respostas[item.key] = { verificado: 'OK', substituido: '', obs: '' }; }));
        const extras = {};
        (modelo.extrasInputs || []).forEach(c => { extras[c.key] = ''; });
        gravarChecklistNoCampo(osId, { modeloId: novoModeloId, respostas, extras });
    }
    atualizarResumoChecklistOS(osId);
    autoSalvarRascunho();
}

function valorStatusLabel(valor) { return valor === 'NA' ? 'NA' : valor; }

function classesBotaoChecklist(valor, selecionado) {
    const base = 'px-3 py-2 rounded-lg border text-xs font-black transition-all min-w-[54px] ';
    if (!selecionado) return base + 'border-gray-200 bg-white text-gray-500 hover:bg-gray-50';
    if (valor === 'OK') return base + 'border-green-600 bg-green-600 text-white shadow-sm';
    if (valor === 'NOK') return base + 'border-red-600 bg-red-600 text-white shadow-sm';
    return base + 'border-gray-700 bg-gray-700 text-white shadow-sm';
}

function botoesStatusChecklist(campo, atual) {
    return ['OK','NOK','NA'].map(valor => `<button type="button" data-status-btn="${campo}" data-status-value="${valor}" onclick="selecionarChecklistStatus(this, '${campo}', '${valor}')" class="${classesBotaoChecklist(valor, atual === valor)}">${valorStatusLabel(valor)}</button>`).join('');
}

function resumoCabecalhoChecklist(osId) {
    const modelo = getVal('modelo', osId).trim();
    const equipamento = getVal('equipamento', osId).trim();
    return {
        cliente: getVal('cliente', osId).trim() || '-',
        equipamento: equipamento || '-',
        modelo: modelo || '-',
        serie: getVal('serie', osId).trim() || '-',
        tag: getVal('tag', osId).trim() || '-',
        os: getVal('osNum', osId).trim() || '-',
        tecnico: document.getElementById('tecnico')?.value.trim() || '-'
    };
}

function abrirChecklist(osId) {
    const checklist = obterChecklistDoCampo(osId);
    const modelo = checklist ? obterModeloChecklist(checklist.modeloId) : null;
    if (!modelo) { mostrarToast('Selecione primeiro o modelo do checklist.', true); return; }
    checklistOSAtual = String(osId);
    const cab = resumoCabecalhoChecklist(osId);
    document.getElementById('checklistModalTitulo').textContent = `${modelo.codigo} - ${modelo.nome}`;
    document.getElementById('checklistModalSubtitulo').textContent = `O.S. ${cab.os} - ${cab.cliente}`;
    const cabEl = document.getElementById('checklistCabecalhoAuto');
    cabEl.innerHTML = `
        <div><span class="text-[10px] font-bold text-gray-400 uppercase">Cliente</span><div class="font-bold text-gray-800">${escapeHTML(cab.cliente)}</div></div>
        <div><span class="text-[10px] font-bold text-gray-400 uppercase">Equipamento</span><div class="font-bold text-gray-800">${escapeHTML(cab.equipamento)}</div></div>
        <div><span class="text-[10px] font-bold text-gray-400 uppercase">Modelo</span><div class="font-bold text-gray-800">${escapeHTML(cab.modelo)}</div></div>
        <div><span class="text-[10px] font-bold text-gray-400 uppercase">Série / TAG</span><div class="font-bold text-gray-800">${escapeHTML(cab.serie)}${cab.tag !== '-' ? ` / ${escapeHTML(cab.tag)}` : ''}</div></div>
        <div><span class="text-[10px] font-bold text-gray-400 uppercase">Nº O.S.</span><div class="font-bold text-gray-800">${escapeHTML(cab.os)}</div></div>
        <div><span class="text-[10px] font-bold text-gray-400 uppercase">Técnico</span><div class="font-bold text-gray-800">${escapeHTML(cab.tecnico)}</div></div>`;

    let html = '';
    if (modelo.extrasInputs?.length) {
        html += `<section class="bg-amber-50 border border-amber-200 rounded-xl p-4 mb-4"><h4 class="font-black text-amber-900 mb-3 text-sm">Dados adicionais do formulário</h4><div class="grid grid-cols-1 sm:grid-cols-2 gap-3">`;
        modelo.extrasInputs.forEach(campo => {
            html += `<label class="block"><span class="text-xs font-bold text-amber-900">${escapeHTML(campo.label)}</span><input type="text" maxlength="160" data-check-extra="${escapeHTML(campo.key)}" value="${escapeHTML(checklist.extras?.[campo.key] || '')}" class="mt-1 w-full border border-amber-200 bg-white rounded-lg p-2.5 text-sm outline-none focus:ring-2 focus:ring-amber-400"></label>`;
        });
        html += '</div></section>';
    }

    modelo.grupos.forEach(grupo => {
        html += `<section class="mb-5"><div class="sticky top-0 z-10 bg-gray-100 border border-gray-200 rounded-lg px-3 py-2 font-black text-gray-700 text-xs uppercase tracking-wide">${escapeHTML(grupo.titulo)}</div><div class="space-y-3 mt-3">`;
        grupo.itens.forEach(item => {
            const r = checklist.respostas?.[item.key] || {verificado:'',substituido:'',obs:''};
            const limiteObs = limiteObservacaoChecklist(modelo);
            html += `<div class="check-item bg-white border border-gray-200 rounded-xl p-4 shadow-sm" data-check-item="${escapeHTML(item.key)}">
                <div class="font-bold text-gray-900 text-sm mb-3">${escapeHTML(item.label)}</div>
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div><div class="text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-1">Verificado</div><div class="flex gap-2 flex-wrap">${botoesStatusChecklist('verificado', r.verificado)}</div><input type="hidden" data-check-field="verificado" value="${escapeHTML(r.verificado)}"></div>
                    <div><div class="text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-1">Substituído <span class="font-medium normal-case tracking-normal">(opcional)</span></div><div class="flex gap-2 flex-wrap">${botoesStatusChecklist('substituido', r.substituido)}</div><input type="hidden" data-check-field="substituido" value="${escapeHTML(r.substituido)}"></div>
                </div>
                <label class="block mt-3"><span class="flex items-center justify-between gap-2"><span class="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Observação</span><span data-obs-counter class="text-[10px] font-semibold text-gray-400">${Math.min((r.obs || '').length, limiteObs)}/${limiteObs}</span></span><input type="text" maxlength="${limiteObs}" data-check-obs value="${escapeHTML((r.obs || '').slice(0, limiteObs))}" oninput="atualizarContadorObsChecklist(this)" placeholder="Opcional - máximo ${limiteObs} caracteres" class="mt-1 w-full border border-gray-200 bg-gray-50 rounded-lg p-2.5 text-sm outline-none focus:ring-2 focus:ring-blue-500"></label>
            </div>`;
        });
        html += '</div></section>';
    });
    document.getElementById('checklistEditorConteudo').innerHTML = html;
    document.getElementById('modalChecklist').classList.remove('hidden');
    document.body.style.overflow = 'hidden';
    atualizarProgressoChecklistModal();
}

function selecionarChecklistStatus(botao, campo, valor) {
    const item = botao.closest('.check-item');
    if (!item) return;
    const hidden = item.querySelector(`[data-check-field="${campo}"]`);
    if (!hidden) return;
    hidden.value = hidden.value === valor ? '' : valor;
    item.querySelectorAll(`[data-status-btn="${campo}"]`).forEach(btn => {
        const val = btn.dataset.statusValue;
        btn.className = classesBotaoChecklist(val, val === hidden.value);
    });
    atualizarProgressoChecklistModal();
}

function coletarChecklistDoModal() {
    if (!checklistOSAtual) return null;
    const anterior = obterChecklistDoCampo(checklistOSAtual);
    const modelo = anterior ? obterModeloChecklist(anterior.modeloId) : null;
    if (!modelo) return null;
    const respostas = {};
    document.querySelectorAll('#checklistEditorConteudo .check-item').forEach(item => {
        const key = item.dataset.checkItem;
        respostas[key] = {
            verificado: item.querySelector('[data-check-field="verificado"]')?.value || '',
            substituido: item.querySelector('[data-check-field="substituido"]')?.value || '',
            obs: (item.querySelector('[data-check-obs]')?.value || '').trim().slice(0, limiteObservacaoChecklist(modelo))
        };
    });
    const extras = {};
    document.querySelectorAll('#checklistEditorConteudo [data-check-extra]').forEach(el => { extras[el.dataset.checkExtra] = el.value.trim().slice(0,160); });
    return normalizarChecklistPersistido({ modeloId: anterior.modeloId, respostas, extras });
}

function atualizarProgressoChecklistModal() {
    if (!checklistOSAtual) return;
    const checklist = coletarChecklistDoModal();
    const p = resumoProgressoChecklist(checklist);
    const el = document.getElementById('checklistModalProgresso');
    if (el) el.textContent = `${p.completos} de ${p.total} itens completos${p.comNok ? ` • ${p.comNok} com NOK` : ''}`;
}

function guardarFecharChecklist() {
    if (!checklistOSAtual) return;
    const checklist = coletarChecklistDoModal();
    if (checklist) gravarChecklistNoCampo(checklistOSAtual, checklist);
    atualizarResumoChecklistOS(checklistOSAtual);
    document.getElementById('modalChecklist').classList.add('hidden');
    document.body.style.overflow = '';
    checklistOSAtual = null;
    autoSalvarRascunho();
}

function validarChecklistsAntesPDF() {
    let pendentes = 0, selecionados = 0;
    document.querySelectorAll('.os-bloco').forEach(bloco => {
        const id = bloco.getAttribute('data-id');
        const checklist = obterChecklistDoCampo(id);
        if (!checklist) return;
        selecionados++;
        pendentes += resumoProgressoChecklist(checklist).pendentes;
    });
    if (selecionados > 0 && pendentes > 0) return confirm(`Existem ${pendentes} item(ns) do campo VERIFICADO sem preencher. Deseja gerar o PDF mesmo assim?`);
    return true;
}

function formatarDataChecklist(valor) {
    const str = String(valor || '');
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str);
    return m ? `${m[3]}/${m[2]}/${m[1]}` : str;
}

function contextoChecklistPdf(osId, checklist) {
    const modelo = getVal('modelo', osId).trim();
    const equipamento = getVal('equipamento', osId).trim();
    const data = getVal('dt', osId) || getVal('dtInicio', osId) || dataLocalISO();
    const acompanhado = document.getElementById('nomeClienteFinal')?.value.trim() || '';
    const cargo = document.getElementById('cargo')?.value.trim() || '';
    const tecnico = document.getElementById('tecnico')?.value.trim() || '';
    return {
        modeloOuEquipamento: modelo || equipamento,
        serie: getVal('serie', osId).trim(), tag: getVal('tag', osId).trim(), osNum: getVal('osNum', osId).trim(), cliente: getVal('cliente', osId).trim(),
        nomeClienteFinal: acompanhado, cargo, dataChecklist: formatarDataChecklist(data), tecnico,
        acompanhadoComRotulo: acompanhado ? `ACOMPANHADO POR: ${acompanhado}` : 'ACOMPANHADO POR:',
        cargoComRotulo: cargo ? `CARGO: ${cargo}` : 'CARGO:',
        dataComRotulo: `DATA: ${formatarDataChecklist(data)}`,
        tecnicoComRotulo: tecnico ? `TÉCNICO: ${tecnico}` : 'TÉCNICO:',
        extras: checklist?.extras || {}
    };
}

function textoPdfChecklistSeguro(valor) {
    return String(valor || '')
        .replace(/[–—]/g, '-')
        .replace(/[“”]/g, '"')
        .replace(/[‘’]/g, "'")
        .replace(/[^\x20-\xFF]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function ajustarTextoChecklist(font, texto, maxWidth, fontSize, minSize = 4.3) {
    let t = textoPdfChecklistSeguro(texto);
    let size = fontSize;
    while (size > minSize && font.widthOfTextAtSize(t, size) > maxWidth) size -= 0.25;
    if (font.widthOfTextAtSize(t, size) <= maxWidth) return { texto: t, size };
    while (t.length > 1 && font.widthOfTextAtSize(t + '...', size) > maxWidth) t = t.slice(0, -1);
    return { texto: t ? t + '...' : '', size };
}

// Evita ligaturas OpenType em nomes próprios (ex.: 'ti' em Cristian) que alguns
// leitores PDF Android podem renderizar como espaço/glifo incorreto com fontes TTF.
function larguraTextoChecklistSemLigaturas(font, texto, size) {
    return Array.from(textoPdfChecklistSeguro(texto)).reduce((total, ch) => total + font.widthOfTextAtSize(ch, size), 0);
}

function ajustarTextoChecklistSemLigaturas(font, texto, maxWidth, fontSize, minSize = 6) {
    let t = textoPdfChecklistSeguro(texto);
    let size = fontSize;
    while (size > minSize && larguraTextoChecklistSemLigaturas(font, t, size) > maxWidth) size -= 0.25;
    if (larguraTextoChecklistSemLigaturas(font, t, size) <= maxWidth) return { texto: t, size };
    while (t.length > 1 && larguraTextoChecklistSemLigaturas(font, t + '...', size) > maxWidth) t = t.slice(0, -1);
    return { texto: t ? t + '...' : '', size };
}

function desenharTextoChecklistSemLigaturas(page, font, texto, x, y, size, color) {
    const seguro = textoPdfChecklistSeguro(texto);
    let cursorX = x;
    for (const ch of Array.from(seguro)) {
        // O texto já foi normalizado acima. Não normalizar caractere a caractere,
        // pois isso removeria os espaços reais entre nome e sobrenome.
        if (ch !== ' ') page.drawText(ch, { x: cursorX, y, size, font, color });
        cursorX += font.widthOfTextAtSize(ch, size);
    }
}

function limiteObservacaoChecklist(modelo) {
    return Math.max(10, Number(modelo?.colunas?.obsMaxChars) || 40);
}

function atualizarContadorObsChecklist(input) {
    if (!input) return;
    const limite = Number(input.maxLength) > 0 ? Number(input.maxLength) : 40;
    const contador = input.closest('label')?.querySelector('[data-obs-counter]');
    if (!contador) return;
    const atual = input.value.length;
    contador.textContent = `${atual}/${limite}`;
    contador.className = atual >= limite
        ? 'text-[10px] font-bold text-amber-600'
        : 'text-[10px] font-semibold text-gray-400';
}

let checklistFontBytesPromise = null;
async function carregarFontesChecklistPersonalizadas() {
    if (checklistFontBytesPromise) return checklistFontBytesPromise;
    checklistFontBytesPromise = (async () => {
        try {
            const [regularResp, boldResp] = await Promise.all([
                fetch('./fonts/Carlito-Regular.ttf'),
                fetch('./fonts/Carlito-Bold.ttf')
            ]);
            if (!regularResp.ok || !boldResp.ok) throw new Error('Fontes Carlito indisponíveis');
            return {
                regular: new Uint8Array(await regularResp.arrayBuffer()),
                bold: new Uint8Array(await boldResp.arrayBuffer())
            };
        } catch (error) {
            console.warn('Não foi possível carregar as fontes Carlito. A usar fallback.', error);
            return null;
        }
    })();
    return checklistFontBytesPromise;
}

const cacheFontesChecklistPdf = new WeakMap();
async function obterFontesPdfChecklist(pdfDocument, StandardFontsObj) {
    const cache = cacheFontesChecklistPdf.get(pdfDocument);
    if (cache) return cache;

    let font = await pdfDocument.embedFont(StandardFontsObj.Helvetica);
    let fontBold = await pdfDocument.embedFont(StandardFontsObj.HelveticaBold);
    try {
        if (typeof window.fontkit !== 'undefined') {
            pdfDocument.registerFontkit(window.fontkit);
            const bytes = await carregarFontesChecklistPersonalizadas();
            if (bytes?.regular && bytes?.bold) {
                // Importante: não usar subset aqui. O subset da fonte era perdido/corrompido
                // ao copiar as páginas do checklist para o PDF consolidado em alguns leitores Android.
                font = await pdfDocument.embedFont(bytes.regular, { subset: false });
                fontBold = await pdfDocument.embedFont(bytes.bold, { subset: false });
            }
        }
    } catch (error) {
        console.warn('Falha ao embutir fontes personalizadas do checklist. A usar fallback.', error);
    }
    const resultado = { font, fontBold };
    cacheFontesChecklistPdf.set(pdfDocument, resultado);
    return resultado;
}

function desenharCampoChecklist(page, font, texto, campo, rgbFn) {
    texto = textoPdfChecklistSeguro(texto);
    if (!texto) return;
    const { height } = page.getSize();
    const fontSize = Math.min(campo.fontSize || 10, 10);
    const y = height - campo.top - fontSize + 1;
    if (campo.clear) page.drawRectangle({ x: campo.x - 1, y: y - 1.5, width: campo.width + 2, height: fontSize + 4, color: rgbFn(1,1,1) });

    const nomePessoa = campo.source === 'tecnico' || campo.source === 'nomeClienteFinal';
    if (nomePessoa) {
        const fit = ajustarTextoChecklistSemLigaturas(font, texto, campo.width, fontSize, campo.minFontSize || 6);
        desenharTextoChecklistSemLigaturas(page, font, fit.texto, campo.x, y, fit.size, rgbFn(0,0,0));
        return;
    }

    const fit = ajustarTextoChecklist(font, texto, campo.width, fontSize, campo.minFontSize || 6);
    page.drawText(fit.texto, { x: campo.x, y, size: fit.size, font, color: rgbFn(0,0,0) });
}

function desenharStatusChecklist(page, font, valor, x, top, rgbFn, size = 10) {
    if (!valor) return;
    const { height } = page.getSize();
    const texto = valorStatusLabel(valor);
    const tw = font.widthOfTextAtSize(texto, size);
    page.drawText(texto, { x: x - tw / 2, y: height - top - size + 2.8, size, font, color: rgbFn(0,0,0) });
}

async function adicionarChecklistAoMaster(masterPdf, osId, PDFDocumentCtor, StandardFontsObj, rgbFn) {
    const checklist = obterChecklistDoCampo(osId);
    if (!checklist) return;
    const modelo = obterModeloChecklist(checklist.modeloId);
    if (!modelo) return;
    const resposta = await fetch(modelo.pdf);
    if (!resposta.ok) throw new Error(`Modelo ${modelo.codigo} não disponível. Confirme a pasta checklists no GitHub.`);
    const bytes = await resposta.arrayBuffer();
    const pdfChecklist = await PDFDocumentCtor.load(bytes);

    // Primeiro copia as páginas-base para o PDF final. Só depois escreve os dados.
    // Assim, a fonte Carlito/Calibri-compatible é incorporada diretamente no PDF final,
    // evitando letras faltando ou fragmentadas após o copyPages().
    const copias = await masterPdf.copyPages(pdfChecklist, pdfChecklist.getPageIndices());
    copias.forEach(p => masterPdf.addPage(p));
    const paginas = copias;
    const { font, fontBold } = await obterFontesPdfChecklist(masterPdf, StandardFontsObj);
    const ctx = contextoChecklistPdf(osId, checklist);

    (modelo.campos || []).forEach(campo => {
        const pag = paginas[campo.page || 0];
        if (!pag) return;
        let valor = '';
        if (String(campo.source).startsWith('extra:')) valor = ctx.extras[String(campo.source).slice(6)] || '';
        else valor = ctx[campo.source] || '';
        desenharCampoChecklist(pag, font, valor, campo, rgbFn);
    });

    modelo.grupos.forEach(grupo => grupo.itens.forEach(item => {
        const pag = paginas[item.page || 0];
        if (!pag) return;
        const r = checklist.respostas?.[item.key] || {};
        desenharStatusChecklist(pag, fontBold, r.verificado, modelo.colunas.verificadoX, item.top, rgbFn, modelo.colunas.statusFontSize || 10);
        desenharStatusChecklist(pag, fontBold, r.substituido, modelo.colunas.substituidoX, item.top, rgbFn, modelo.colunas.statusFontSize || 10);
        const obs = textoPdfChecklistSeguro(r.obs || '');
        if (obs) {
            const { height } = pag.getSize();
            const fit = ajustarTextoChecklist(font, obs, modelo.colunas.obsWidth, modelo.colunas.obsFontSize || 10, modelo.colunas.obsMinFontSize || 6);
            pag.drawText(fit.texto, { x: modelo.colunas.obsX, y: height - item.top - fit.size + 2.4, size: fit.size, font, color: rgbFn(0,0,0) });
        }
    }));

}

let documentoAtualId = novoIdLocal();
let logoImgData = null, logoImgFormat = 'PNG', imgObject = null;
let urlDownloadGerado = null; 
let arquivoPdfPendentePartilha = null;
let urlPdfPendentePartilha = null;
let tituloPdfPendentePartilha = '';
let textoPdfPendentePartilha = '';
let objUrlPreview = null;
let padTecnico, padCliente, padExpandido, alvoAssinaturaAtual = null;

let currentZoom = 1, startZoom = 1, startDist = 0;
let pinchStartScrollLeft = 0, pinchStartScrollTop = 0, pinchStartViewportX = 0, pinchStartViewportY = 0;
let registosBancoHoras = [];
let bancoHorasEdicaoId = null;
let bancoHorasOSDataOpcoes = [];
let bancoHorasAutoFillAnterior = null;
let contadorOS = 0;

let mediaStreamCamera = null;
let cameraSessaoId = 0;
let cameraPreviewsLiberados = false;
let cameraFotosCapturadasSessao = 0;
let cameraPersistenciaPendente = Promise.resolve();
let cameraProtecaoAgendada = false;
let cameraPromessaPreAquecida = null;
let cameraPreAquecimentoOsId = null;
let cameraPreAquecimentoTimer = null;
let cameraOrientacaoHandler = null;
let cameraUltimaOrientacaoFisica = { beta: null, gamma: null, ts: 0 };
let osIdAtualFoto = null;
let timeoutRascunho = null;
let filaRascunho = Promise.resolve();
let formularioSujo = false;
let revisaoFormulario = 0;
let salvamentoManualEmAndamento = false;
let restaurandoDocumento = false;
let pdfPreviewDoc = null;
let pdfPreviewPaginaAtual = 1;
let pdfPreviewModoEconomico = false;
let pdfPreviewRenderTask = null;
let pdfPreviewHotspotsAssinatura = [];
let assinaturaAbertaPeloPreview = false;
let atualizandoPreviewAssinatura = false;
let previewAssinaturaAtualizacaoPendente = false;
let previewPdfSujoPorAssinatura = false;
let toastTimeoutId = null;
let limpezaMidiaEmAndamento = false;
let integridadeMidiasTimer = null;
let ultimaVerificacaoMidiasTs = 0;
let ultimoResultadoIntegridadeMidias = null;
let ultimoResumoDiagnostico = '';
const thumbnailsEmCriacao = new Set();

const APP_VERSION = 118;
const LOGIN_PROFILE_PHOTO_KEY = 'app_profile_photo';
const STORAGE_GUARD_KEY = 'multi_os_storage_guard_v105';
const STORAGE_PROBE_KEY = '__multi_os_storage_probe_v105';
let criacaoSenhaComDadosAutorizada = false;
let historicoCarregamentoSeq = 0;
// v117: campos críticos recebem proteção redundante para não desaparecerem ao reabrir uma O.S.
let kmTotalAlteradoPeloUsuario = false;
let assinaturaTecnicoAlteradaPeloUsuario = false;
let assinaturaClienteAlteradaPeloUsuario = false;
const CRITICAL_DOC_PREFIX = 'critical_doc_v117_';
const PDF_PREVIEW_ECONOMICO_BYTES = 10 * 1024 * 1024; // 10 MB: muda apenas a forma de visualizar
const PDF_PREVIEW_ECONOMICO_PAGINAS = 6; // v87: relatórios longos renderizam uma página por vez para poupar RAM
const ANEXO_PDF_MAX_BYTES = 20 * 1024 * 1024; // protege a memória do celular
const BACKUP_IMPORT_MAX_BYTES = 100 * 1024 * 1024;
const MAX_LOG_ERROS = 50;
const SAVE_PENDING_LOCAL_KEY = 'multi_os_save_pending_v118';
const SAVE_PENDING_DB_KEY = 'diagnostico_pendencias_salvamento_v118';
const FOTO_MAX_DIM = 1600;
const FOTO_JPEG_QUALIDADE = 0.72;
const FOTO_THUMB_MAX_DIM = 420;
const FOTO_THUMB_JPEG_QUALIDADE = 0.62;
const CAMERA_PENDING_KEY = 'captura_camera_pendente_v68';
const CAMERA_RESTORE_MAX_AGE_MS = 10 * 60 * 1000;
const MEDIA_PHOTO_PREFIX = 'media_photo_';
const MEDIA_PDF_PREFIX = 'media_pdf_';
const MEDIA_THUMB_PREFIX = 'media_thumb_';
const MEDIA_META_PREFIX = 'media_meta_';
const MEDIA_ORPHAN_GRACE_MS = 24 * 60 * 60 * 1000;
const DRAFT_PREFIX = 'draft_doc_';
const DRAFT_INDEX_KEY = 'draft_index_v73';
const DRAFT_MIGRATION_KEY = 'migracao_drafts_v73';
// v84: associa cada mídia criada ao documento que a originou. Isso impede que
// salvar uma O.S. apague por engano Blobs pertencentes a outra O.S./rascunho.
const midiasCriadasSessao = new Map();

const truncarStr = (str, max) => (str && str.length > max) ? str.substring(0, max - 3) + '...' : (str || '');
const getVal = (campo, id) => document.getElementById(`${campo}_${id}`) ? document.getElementById(`${campo}_${id}`).value : '';
const signatureOptions = { minWidth: 0.8, maxWidth: 1.6, penColor: "rgb(15,23,42)", backgroundColor: "rgba(255,255,255,0)" };

function escapeHTML(str) {
    if (str === null || str === undefined) return '';
    return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
}

function dataLocalISO(data = new Date()) {
    const offset = data.getTimezoneOffset();
    return new Date(data.getTime() - offset * 60000).toISOString().slice(0, 10);
}

function idLocalSeguro(valor) {
    return typeof valor === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(valor);
}

function novoIdLocal() {
    if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
    const aleatorio = Math.random().toString(36).slice(2, 12);
    return `${Date.now()}_${aleatorio}`;
}


// === RASCUNHOS POR DOCUMENTO (v73) ===
function chaveRascunhoDocumento(id) {
    const seguro = String(id || '');
    return idLocalSeguro(seguro) ? `${DRAFT_PREFIX}${seguro}` : null;
}

async function obterIndiceRascunhos() {
    if (typeof localforage === 'undefined') return [];
    const idx = await localforage.getItem(DRAFT_INDEX_KEY);
    if (!Array.isArray(idx)) return [];
    return idx.filter(x => x && idLocalSeguro(String(x.id || ''))).map(x => ({ id: String(x.id), atualizadoEm: String(x.atualizadoEm || '') }));
}

async function salvarIndiceRascunhos(indice) {
    if (typeof localforage === 'undefined') return;
    const normalizado = Array.isArray(indice) ? indice.filter(x => x && idLocalSeguro(String(x.id || ''))).slice(0, 50) : [];
    await localforage.setItem(DRAFT_INDEX_KEY, normalizado);
}

async function salvarRascunhoPersistente(doc, espelharLegado = true) {
    if (typeof localforage === 'undefined' || !doc || !idLocalSeguro(String(doc.id || ''))) return false;
    const chave = chaveRascunhoDocumento(doc.id);
    if (!chave) return false;
    const executar = async () => {
        await localforage.setItem(chave, doc);
        const idx = await obterIndiceRascunhos();
        const atualizadoEm = String(doc.dataAtualizacao || new Date().toISOString());
        await salvarIndiceRascunhos([{ id: String(doc.id), atualizadoEm }, ...idx.filter(x => x.id !== String(doc.id))]);
        // Mantém a chave histórica como espelho durante a v73 para downgrade/recuperação.
        if (espelharLegado) await localforage.setItem('draft_os', doc);
        return true;
    };
    const operacao = filaRascunho.then(executar, executar);
    filaRascunho = operacao.catch(() => {});
    return operacao;
}

async function removerRascunhoPersistente(id) {
    if (typeof localforage === 'undefined' || !idLocalSeguro(String(id || ''))) return;
    try { await filaRascunho; } catch (_) {}
    const chave = chaveRascunhoDocumento(id);
    if (chave) await localforage.removeItem(chave);
    const idx = await obterIndiceRascunhos();
    await salvarIndiceRascunhos(idx.filter(x => x.id !== String(id)));
    const legado = await localforage.getItem('draft_os');
    if (legado?.id === id || String(legado?.id || '') === String(id)) await localforage.removeItem('draft_os');
}

async function migrarRascunhoLegadoV73() {
    if (typeof localforage === 'undefined') return;
    const legado = await localforage.getItem('draft_os');
    if (legado && idLocalSeguro(String(legado.id || '')) && Array.isArray(legado.ordens)) {
        const chave = chaveRascunhoDocumento(legado.id);
        const existente = chave ? await localforage.getItem(chave) : null;
        if (!existente) await salvarRascunhoPersistente(legado, false);
    }
    if (!await localforage.getItem(DRAFT_MIGRATION_KEY)) {
        await localforage.setItem(DRAFT_MIGRATION_KEY, { concluidaEm: new Date().toISOString(), legadoPreservado: true });
    }
}

async function obterRascunhoDocumento(id) {
    if (typeof localforage === 'undefined' || !idLocalSeguro(String(id || ''))) return null;
    const chave = chaveRascunhoDocumento(id);
    const novo = chave ? await localforage.getItem(chave) : null;
    if (novo?.id && Array.isArray(novo.ordens)) return novo;
    const legado = await localforage.getItem('draft_os');
    return String(legado?.id || '') === String(id) && Array.isArray(legado?.ordens) ? legado : null;
}

async function listarRascunhosPersistentes() {
    if (typeof localforage === 'undefined') return [];
    try { await filaRascunho; } catch (_) {}
    await migrarRascunhoLegadoV73();
    const idx = await obterIndiceRascunhos();
    const resultado = [];
    const vistos = new Set();
    for (const meta of idx) {
        const draft = await obterRascunhoDocumento(meta.id);
        if (draft && !vistos.has(String(draft.id))) { resultado.push(draft); vistos.add(String(draft.id)); }
    }
    // Recupera também chaves específicas caso o índice tenha sido interrompido durante uma escrita.
    const keys = await localforage.keys();
    for (const key of keys.filter(k => k.startsWith(DRAFT_PREFIX))) {
        const id = key.slice(DRAFT_PREFIX.length);
        if (!idLocalSeguro(id) || vistos.has(id)) continue;
        const draft = await localforage.getItem(key);
        if (draft && Array.isArray(draft.ordens)) { resultado.push(draft); vistos.add(id); }
    }
    return resultado.sort((a,b) => String(b.dataAtualizacao || '').localeCompare(String(a.dataAtualizacao || '')));
}

async function confirmarSaidaComAlteracoes(destinoId = null) {
    if (!formularioSujo || !documentoAtualId || String(destinoId || '') === String(documentoAtualId)) return true;
    const guardar = confirm('Há alterações não salvas nesta O.S.\n\nOK = guardar um rascunho e continuar.\nCancelar = escolher se deseja descartar ou permanecer aqui.');
    if (guardar) {
        const ok = await autoSalvarRascunho(true);
        if (!ok) { mostrarToast('Não foi possível guardar o rascunho. A navegação foi cancelada para proteger os dados.', true); return false; }
        return true;
    }
    const descartar = confirm('Descartar as alterações não salvas e continuar?\n\nOK = descartar.\nCancelar = permanecer nesta O.S.');
    if (!descartar) return false;
    try { await removerRascunhoPersistente(documentoAtualId); } catch (_) {}
    return true;
}

async function prepararAtualizacaoSegura() {
    if (typeof localforage === 'undefined') {
        if (formularioSujo) { mostrarToast('Atualização adiada: armazenamento indisponível para proteger o trabalho atual.', true); return false; }
        return true;
    }
    try {
        // Mesmo que o usuário esteja olhando Histórico/Banco de Horas, o formulário em memória
        // pode conter alterações ainda não gravadas. Salva o snapshot diretamente antes do reload.
        if (formularioSujo && document.querySelector('.os-bloco')) {
            await salvarRascunhoPersistente(recolherDadosDoFormulario(), true);
            return true;
        }
        const novaOs = document.getElementById('novaOs');
        if (novaOs && !novaOs.classList.contains('hidden')) await autoSalvarRascunho(true);
        return true;
    } catch (e) {
        console.error('Falha ao preparar atualização segura:', e);
        registrarErroApp('prepararAtualizacaoSegura', e);
        mostrarToast('Atualização adiada porque o rascunho não pôde ser salvo.', true);
        return false;
    }
}
window.prepararAtualizacaoSegura = prepararAtualizacaoSegura;

// === MÍDIAS / THUMBNAILS / COLETA DE LIXO (v73) ===
function chaveMetaMidia(chaveMidia) { return `${MEDIA_META_PREFIX}${chaveMidia}`; }
function thumbKeyPorMediaId(mediaId) { return `${MEDIA_THUMB_PREFIX}${mediaId}`; }

async function registrarMetaMidia(chaveMidia, extras = {}) {
    if (typeof localforage === 'undefined' || !chaveMidia) return;
    try {
        const chaveMeta = chaveMetaMidia(chaveMidia);
        const anterior = await localforage.getItem(chaveMeta);
        const agora = Date.now();
        await localforage.setItem(chaveMeta, {
            criadoEm: Number(anterior?.criadoEm || extras.criadoEm || agora),
            ultimaReferenciaEm: Number(extras.ultimaReferenciaEm || anterior?.ultimaReferenciaEm || agora),
            documentoId: String(extras.documentoId || anterior?.documentoId || documentoAtualId || ''),
            tipo: String(extras.tipo || anterior?.tipo || ''),
            orfaoDesde: extras.orfaoDesde === null ? null : Number(extras.orfaoDesde || anterior?.orfaoDesde || 0) || null
        });
    } catch (_) {}
}

async function removerChaveMidiaComRelacionados(chave) {
    if (typeof localforage === 'undefined' || !chave) return 0;
    let bytes = 0;
    const removerUma = async k => {
        try {
            const valor = await localforage.getItem(k);
            if (valor instanceof Blob) bytes += valor.size;
            await localforage.removeItem(k);
            await localforage.removeItem(chaveMetaMidia(k));
        } catch (_) {}
        midiasCriadasSessao.delete(k);
    };
    await removerUma(chave);
    if (chave.startsWith(MEDIA_PHOTO_PREFIX)) {
        const mediaId = chave.slice(MEDIA_PHOTO_PREFIX.length);
        await removerUma(thumbKeyPorMediaId(mediaId));
    }
    return bytes;
}

function idsMidiaDocumentoComThumbnails(doc) {
    const refs = idsMidiaDocumento(doc);
    const expandido = new Set(refs);
    for (const chave of refs) {
        if (chave.startsWith(MEDIA_PHOTO_PREFIX)) expandido.add(thumbKeyPorMediaId(chave.slice(MEDIA_PHOTO_PREFIX.length)));
    }
    return expandido;
}

async function coletarReferenciasMidiaSeguras() {
    if (typeof localforage === 'undefined') throw new Error('Armazenamento indisponível');
    const refs = new Set();
    const adicionarDoc = doc => { for (const k of idsMidiaDocumentoComThumbnails(doc)) refs.add(k); };

    const historico = await obterHistoricoSalvo();
    for (const meta of historico) {
        if (!idLocalSeguro(String(meta?.id || ''))) continue;
        const doc = await localforage.getItem(`os_doc_${meta.id}`);
        if (!doc) throw new Error(`Documento ativo ${meta.id} não pôde ser lido; limpeza cancelada.`);
        adicionarDoc(doc);
    }

    const lixeira = await obterLixeiraOS();
    for (const meta of lixeira) {
        if (!idLocalSeguro(String(meta?.id || ''))) continue;
        const doc = await localforage.getItem(`trash_os_doc_${meta.id}`);
        if (!doc) throw new Error(`Documento da lixeira ${meta.id} não pôde ser lido; limpeza cancelada.`);
        adicionarDoc(doc);
    }

    const drafts = await listarRascunhosPersistentes();
    drafts.forEach(adicionarDoc);
    const legado = await localforage.getItem('draft_os');
    if (legado?.ordens) adicionarDoc(legado);

    // Protege também o formulário que está aberto, mesmo antes do próximo autosave.
    try {
        if (document.querySelector('.os-bloco')) adicionarDoc(recolherDadosDoFormulario());
    } catch (_) {}
    return refs;
}

async function limparMidiasOrfasSeguro() {
    if (limpezaMidiaEmAndamento || typeof localforage === 'undefined') return null;
    limpezaMidiaEmAndamento = true;
    const inicio = Date.now();
    try {
        const refs = await coletarReferenciasMidiaSeguras();
        const keys = await localforage.keys();
        const midias = keys.filter(k => k.startsWith(MEDIA_PHOTO_PREFIX) || k.startsWith(MEDIA_PDF_PREFIX) || k.startsWith(MEDIA_THUMB_PREFIX));
        let removidos = 0, bytesLiberados = 0, protegidosGrace = 0;
        const removidas = new Set();
        const agora = Date.now();

        for (const chave of midias) {
            if (removidas.has(chave)) continue;
            if (refs.has(chave)) {
                await registrarMetaMidia(chave, { ultimaReferenciaEm: agora, orfaoDesde: null });
                continue;
            }

            const metaKey = chaveMetaMidia(chave);
            const meta = await localforage.getItem(metaKey);
            if (!meta || !Number(meta.orfaoDesde)) {
                await registrarMetaMidia(chave, { criadoEm: Number(meta?.criadoEm || agora), orfaoDesde: agora });
                protegidosGrace++;
                continue;
            }
            if (agora - Number(meta.orfaoDesde) < MEDIA_ORPHAN_GRACE_MS) { protegidosGrace++; continue; }

            bytesLiberados += await removerChaveMidiaComRelacionados(chave);
            removidos++;
            removidas.add(chave);
            if (chave.startsWith(MEDIA_PHOTO_PREFIX)) removidas.add(thumbKeyPorMediaId(chave.slice(MEDIA_PHOTO_PREFIX.length)));
        }

        const resultado = { executadaEm: new Date().toISOString(), removidos, bytesLiberados, protegidosGrace, duracaoMs: Date.now() - inicio };
        await localforage.setItem('diagnostico_ultima_limpeza_midias_v73', resultado);
        if (removidos) console.info(`Multi-OS: limpeza segura removeu ${removidos} mídia(s) órfã(s), liberando ${Math.round(bytesLiberados/1024)} KB.`);
        return resultado;
    } catch (e) {
        console.warn('Limpeza de mídias cancelada por segurança:', e);
        registrarErroApp('limparMidiasOrfasSeguro', e);
        return null;
    } finally { limpezaMidiaEmAndamento = false; }
}

function agendarLimpezaMidiasOrfas(atrasoMs = 2500) {
    const executar = () => { void limparMidiasOrfasSeguro(); };
    if (typeof requestIdleCallback === 'function') setTimeout(() => requestIdleCallback(executar, { timeout: 2500 }), Math.max(0, atrasoMs));
    else setTimeout(executar, Math.max(0, atrasoMs));
}

function cancelarAutoSavePendente() {
    if (timeoutRascunho) clearTimeout(timeoutRascunho);
    timeoutRascunho = null;
}

function marcarFormularioAlterado() {
    if (restaurandoDocumento) return;
    revisaoFormulario++;
    formularioSujo = true;
    atualizarIndicadorRascunho('Alterações aguardando proteção', 'edicao');
    cancelarAutoSavePendente();
    timeoutRascunho = setTimeout(autoSalvarRascunho, 3000);
    agendarVerificacaoIntegridadeAtual(1200, false);
}

async function solicitarPersistenciaArmazenamento() {
    try {
        if (navigator.storage?.persisted && await navigator.storage.persisted()) return true;
        if (navigator.storage?.persist) return !!(await navigator.storage.persist());
    } catch (e) { console.warn('Persistência de armazenamento não pôde ser solicitada:', e); }
    return false;
}

function lerProtecaoArmazenamentoLocal() {
    try {
        const bruto = localStorage.getItem(STORAGE_GUARD_KEY);
        const obj = bruto ? JSON.parse(bruto) : null;
        return obj && typeof obj === 'object' ? obj : null;
    } catch (_) { return null; }
}

function gravarProtecaoArmazenamentoLocal(parcial = {}) {
    try {
        const anterior = lerProtecaoArmazenamentoLocal() || {};
        const novo = { ...anterior, ...parcial, versao: APP_VERSION, atualizadoEm: new Date().toISOString() };
        localStorage.setItem(STORAGE_GUARD_KEY, JSON.stringify(novo));
        return novo;
    } catch (_) { return null; }
}

async function verificarArmazenamentoOperacional(tentativas = 3) {
    if (typeof localforage === 'undefined') throw new Error('Armazenamento local indisponível.');
    let ultimoErro = null;
    for (let i = 0; i < Math.max(1, tentativas); i++) {
        try {
            if (typeof localforage.ready === 'function') await localforage.ready();
            const token = `${Date.now()}_${i}_${Math.random().toString(36).slice(2)}`;
            await localforage.setItem(STORAGE_PROBE_KEY, token);
            const lido = await localforage.getItem(STORAGE_PROBE_KEY);
            if (lido !== token) throw new Error('Teste de leitura/gravação do armazenamento falhou.');
            await localforage.removeItem(STORAGE_PROBE_KEY);
            return true;
        } catch (e) {
            ultimoErro = e;
            await new Promise(r => setTimeout(r, 120 * (i + 1)));
        }
    }
    throw ultimoErro || new Error('Armazenamento local não respondeu.');
}

async function obterResumoArmazenamentoLocal() {
    await verificarArmazenamentoOperacional(2);
    const keys = await localforage.keys();
    const historicoBruto = await localforage.getItem('historico_os');
    const pinSalvo = await localforage.getItem('app_pin');
    const docsCount = keys.filter(k => k.startsWith('os_doc_')).length;
    const draftsCount = keys.filter(k => k.startsWith('draft_doc_')).length;
    const trashCount = keys.filter(k => k.startsWith('trash_os_doc_')).length;
    const historicoCount = Array.isArray(historicoBruto) ? historicoBruto.length : 0;
    return { keys, historicoBruto, pinSalvo, docsCount, draftsCount, trashCount, historicoCount, dadosExistem: docsCount > 0 || draftsCount > 0 || trashCount > 0 || historicoCount > 0 };
}

async function atualizarProtecaoArmazenamentoConhecido(parcial = {}) {
    try {
        const resumo = await obterResumoArmazenamentoLocal();
        const anterior = lerProtecaoArmazenamentoLocal() || {};
        gravarProtecaoArmazenamentoLocal({
            pinEsperado: parcial.pinEsperado !== undefined ? !!parcial.pinEsperado : (anterior.pinEsperado || !!resumo.pinSalvo),
            dadosEsperados: parcial.dadosEsperados !== undefined ? !!parcial.dadosEsperados : (anterior.dadosEsperados || resumo.dadosExistem),
            historicoCount: parcial.historicoCount !== undefined ? Number(parcial.historicoCount || 0) : resumo.historicoCount,
            docsCount: resumo.docsCount, draftsCount: resumo.draftsCount, trashCount: resumo.trashCount
        });
    } catch (_) {}
}


function lerPendenciasSalvamentoLocal() {
    try {
        const bruto = localStorage.getItem(SAVE_PENDING_LOCAL_KEY);
        const lista = bruto ? JSON.parse(bruto) : [];
        return Array.isArray(lista) ? lista.filter(x => x && typeof x === 'object') : [];
    } catch (_) { return []; }
}

function gravarPendenciasSalvamentoLocal(lista) {
    try { localStorage.setItem(SAVE_PENDING_LOCAL_KEY, JSON.stringify((Array.isArray(lista) ? lista : []).slice(0, 80))); } catch (_) {}
}

async function obterPendenciasSalvamento() {
    const locais = lerPendenciasSalvamentoLocal();
    let banco = [];
    try {
        if (typeof localforage !== 'undefined') {
            const valor = await localforage.getItem(SAVE_PENDING_DB_KEY);
            if (Array.isArray(valor)) banco = valor;
        }
    } catch (_) {}
    const mapa = new Map();
    [...banco, ...locais].forEach(item => {
        if (!item || typeof item !== 'object') return;
        const chave = String(item.chave || `${item.documentoId || 'sem-id'}:${item.tipo || 'salvamento'}`);
        const anterior = mapa.get(chave);
        if (!anterior || String(item.atualizadoEm || item.data || '') >= String(anterior.atualizadoEm || anterior.data || '')) mapa.set(chave, { ...item, chave });
    });
    return [...mapa.values()].sort((a,b) => String(b.atualizadoEm || b.data || '').localeCompare(String(a.atualizadoEm || a.data || ''))).slice(0, 80);
}

async function persistirPendenciasSalvamento(lista) {
    const normalizada = (Array.isArray(lista) ? lista : []).slice(0, 80);
    gravarPendenciasSalvamentoLocal(normalizada);
    try { if (typeof localforage !== 'undefined') await localforage.setItem(SAVE_PENDING_DB_KEY, normalizada); } catch (_) {}
    return normalizada;
}

function identificarOSAtualParaPendencia() {
    const primeiro = document.querySelector('.os-bloco');
    const id = primeiro?.getAttribute('data-id');
    return {
        documentoId: String(documentoAtualId || ''),
        osNum: id ? String(getVal('osNum', id) || '').trim() : '',
        cliente: id ? String(getVal('cliente', id) || '').trim() : ''
    };
}

async function registrarPendenciaSalvamento({ documentoId = '', tipo = 'salvamento_oficial', motivo = '', osNum = '', cliente = '' } = {}) {
    try {
        const id = String(documentoId || documentoAtualId || 'sem-id');
        const chave = `${id}:${String(tipo || 'salvamento_oficial')}`;
        const lista = await obterPendenciasSalvamento();
        const agora = new Date().toISOString();
        const existente = lista.find(x => x.chave === chave);
        const item = {
            chave, documentoId: id, tipo: String(tipo || 'salvamento_oficial'),
            osNum: String(osNum || existente?.osNum || '').trim(),
            cliente: String(cliente || existente?.cliente || '').trim(),
            motivo: String(motivo || 'Falha de confirmação do salvamento').slice(0, 500),
            data: existente?.data || agora, atualizadoEm: agora, resolvida: false, resolvidaEm: null
        };
        const nova = [item, ...lista.filter(x => x.chave !== chave)].slice(0, 80);
        await persistirPendenciasSalvamento(nova);
        return item;
    } catch (_) { return null; }
}

async function resolverPendenciasSalvamento(documentoId, tipos = null) {
    try {
        const id = String(documentoId || '');
        if (!id) return false;
        const filtroTipos = Array.isArray(tipos) ? new Set(tipos.map(String)) : null;
        const lista = await obterPendenciasSalvamento();
        let alterou = false;
        const agora = new Date().toISOString();
        const nova = lista.map(item => {
            if (String(item.documentoId || '') !== id || item.resolvida || (filtroTipos && !filtroTipos.has(String(item.tipo || '')))) return item;
            alterou = true;
            return { ...item, resolvida: true, resolvidaEm: agora, atualizadoEm: agora };
        });
        if (alterou) await persistirPendenciasSalvamento(nova);
        return alterou;
    } catch (_) { return false; }
}

async function registrarErroApp(origem, erro) {
    try {
        if (typeof localforage === 'undefined') return;
        const atual = await localforage.getItem('diagnostico_erros_v68');
        const lista = Array.isArray(atual) ? atual : [];
        lista.unshift({ data: new Date().toISOString(), origem: String(origem || 'desconhecida').slice(0,120), mensagem: String(erro?.message || erro || 'Erro desconhecido').slice(0,500) });
        await localforage.setItem('diagnostico_erros_v68', lista.slice(0, MAX_LOG_ERROS));
    } catch (_) {}
}

window.addEventListener('error', e => registrarErroApp('window.error', e.error || e.message));
window.addEventListener('unhandledrejection', e => registrarErroApp('unhandledrejection', e.reason));

function formatarBytesDiagnostico(bytes) {
    const n = Number(bytes || 0);
    if (!Number.isFinite(n) || n <= 0) return '0 MB';
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
    return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function fecharDiagnosticoApp() {
    document.getElementById('modalDiagnostico')?.classList.add('hidden');
}

async function abrirDiagnosticoApp() {
    const modal = document.getElementById('modalDiagnostico');
    if (!modal) return;
    modal.classList.remove('hidden');
    await executarDiagnosticoApp();
}

async function executarDiagnosticoApp() {
    const setTxt = (id, txt, classe = '') => {
        const el = document.getElementById(id); if (!el) return;
        el.textContent = txt; el.classList.remove('diag-ok','diag-warn','diag-error'); if (classe) el.classList.add(classe);
    };
    const geral = document.getElementById('diagOverall');
    if (geral) geral.innerHTML = '<strong>Verificando dados locais...</strong><div style="font-size:.72rem;color:var(--app-muted);margin-top:4px">Nenhum dado será apagado durante o diagnóstico.</div>';
    try {
        if (typeof localforage === 'undefined') throw new Error('Armazenamento local indisponível');
        const [historico, rascunhos, keys, erros, ultimaValidacao, ultimaIntegracaoBh, pendenciasSalvamento] = await Promise.all([
            obterHistoricoSalvo(),
            listarRascunhosPersistentes(),
            localforage.keys(),
            localforage.getItem('diagnostico_erros_v68'),
            localforage.getItem('diagnostico_ultima_validacao_v88'),
            localforage.getItem('diagnostico_ultima_integracao_bh_v94').then(v => v || localforage.getItem('diagnostico_ultima_integracao_bh_v93')),
            obterPendenciasSalvamento()
        ]);
        const fotosFisicas = keys.filter(k => k.startsWith(MEDIA_PHOTO_PREFIX)).length;
        const pdfsFisicos = keys.filter(k => k.startsWith(MEDIA_PDF_PREFIX)).length;
        const thumbs = keys.filter(k => k.startsWith(MEDIA_THUMB_PREFIX)).length;
        let uso = 0, quota = 0, persistente = false;
        try { const est = await navigator.storage?.estimate?.(); uso = Number(est?.usage || 0); quota = Number(est?.quota || 0); } catch (_) {}
        try { persistente = !!(await navigator.storage?.persisted?.()); } catch (_) {}
        let cachesApp = [];
        try { cachesApp = (await caches.keys()).filter(k => k.startsWith('multios-pro-')); } catch (_) {}
        const swAtivo = !!navigator.serviceWorker?.controller;
        const integridade = await verificarIntegridadeTodasMidias();
        const integridadeAtual = await verificarIntegridadeMidiasAtual(true);

        let estadoAtual = 'Nova O.S. / em edição';
        let docSalvo = null, draftAtual = null;
        try { docSalvo = idLocalSeguro(String(documentoAtualId || '')) ? await localforage.getItem(`os_doc_${documentoAtualId}`) : null; } catch (_) {}
        try { draftAtual = await obterRascunhoDocumento(documentoAtualId); } catch (_) {}
        if (docSalvo && !formularioSujo) estadoAtual = 'O.S. confirmada no Histórico';
        else if (draftAtual) estadoAtual = formularioSujo ? 'Alterada; rascunho anterior existe' : 'Rascunho protegido';
        else if (formularioSujo) estadoAtual = 'Alterações aguardando rascunho';

        setTxt('diagVersao', `v${APP_VERSION} • ${cachesApp.length ? cachesApp.join(', ') : 'cache não identificado'}`, swAtivo ? 'diag-ok' : 'diag-warn');
        setTxt('diagStorage', `${formatarBytesDiagnostico(uso)} usados${quota ? ` de ${formatarBytesDiagnostico(quota)}` : ''} • ${persistente ? 'persistente' : 'persistência não confirmada'}`, persistente ? 'diag-ok' : 'diag-warn');
        const metadadosV94 = historico.filter(m => Number(m?.metaVersao || 0) >= 94).length;
        setTxt('diagDocumentos', `${historico.length} O.S. • ${rascunhos.length} rascunho(s) • índice avançado ${metadadosV94}/${historico.length}`, metadadosV94 === historico.length ? 'diag-ok' : 'diag-warn');
        setTxt('diagMidias', `${fotosFisicas} foto(s) Blob • ${pdfsFisicos} PDF(s) • ${thumbs} miniatura(s)`, (integridade.ok && integridadeAtual?.ok !== false) ? 'diag-ok' : 'diag-error');
        setTxt('diagEstadoAtual', estadoAtual, formularioSujo ? 'diag-warn' : 'diag-ok');
        setTxt('diagConectividade', `${navigator.onLine ? 'Online' : 'Offline'} • Service Worker ${swAtivo ? 'ativo' : 'sem controle'}`, swAtivo ? 'diag-ok' : 'diag-warn');
        setTxt('diagBancoHoras', `${registosBancoHoras.length} lançamento(s) • preenchimento manual com apoio das O.S. por data`, 'diag-ok');
        const pendenciasAtivas = (Array.isArray(pendenciasSalvamento) ? pendenciasSalvamento : []).filter(p => !p.resolvida);
        setTxt('diagPendencias', pendenciasAtivas.length ? `${pendenciasAtivas.length} pendência(s) de salvamento` : 'Nenhuma pendência de salvamento', pendenciasAtivas.length ? 'diag-warn' : 'diag-ok');

        const listaInt = document.getElementById('diagIntegridadeLista');
        if (listaInt) {
            const itens = [];
            if (integridadeAtual) itens.push(`<div class="diag-row"><span>Formulário atual</span><strong class="${integridadeAtual.ok ? 'diag-ok' : 'diag-error'}">${integridadeAtual.protegidas}/${integridadeAtual.total} ${integridadeAtual.ok ? 'OK' : 'ATENÇÃO'}</strong></div>`);
            itens.push(`<div class="diag-row"><span>Histórico + rascunhos</span><strong>${integridade.protegidas}/${integridade.total}</strong></div>`);
            if (integridade.ok && integridadeAtual?.ok !== false) itens.push('<div class="diag-row"><span>Todas as fotos e anexos referenciados foram encontrados.</span><strong class="diag-ok">OK</strong></div>');
            else {
                (integridadeAtual?.faltantes || []).slice(0, 4).forEach(f => itens.push(`<div class="diag-row"><span>Formulário atual: ${escapeHTML(f)}</span><strong class="diag-error">FALTANDO</strong></div>`));
                integridade.faltantes.slice(0, 8).forEach(f => itens.push(`<div class="diag-row"><span>${escapeHTML(f)}</span><strong class="diag-error">FALTANDO</strong></div>`));
            }
            const excedentes = Math.max(0, (integridade.faltantes.length - 8)) + Math.max(0, ((integridadeAtual?.faltantes?.length || 0) - 4));
            if (excedentes) itens.push(`<div class="diag-row"><span>Outras ocorrências</span><strong class="diag-error">+${excedentes}</strong></div>`);
            if (ultimaValidacao?.data) itens.push(`<div class="diag-row"><span>Última validação bloqueada</span><strong>${escapeHTML(new Date(ultimaValidacao.data).toLocaleString('pt-BR'))}</strong></div>`);
            listaInt.innerHTML = itens.join('');
        }

        const listaPendencias = document.getElementById('diagPendenciasLista');
        if (listaPendencias) {
            if (!pendenciasAtivas.length) {
                listaPendencias.innerHTML = '<div class="diag-row"><span>Nenhuma pendência de salvamento registrada.</span><strong class="diag-ok">OK</strong></div>';
            } else {
                listaPendencias.innerHTML = pendenciasAtivas.slice(0, 12).map(p => {
                    const tipo = p.tipo === 'protecao_extra' ? 'Proteção extra de KM/assinaturas' : (p.tipo === 'alteracoes_pos_salvamento' ? 'Alterações posteriores ao salvamento' : 'Salvamento oficial');
                    const identificacao = [p.osNum ? `O.S. ${p.osNum}` : '', p.cliente || ''].filter(Boolean).join(' • ') || 'O.S. atual';
                    const quando = p.atualizadoEm || p.data;
                    return `<div class="diag-row"><span><strong>${escapeHTML(tipo)}</strong><br>${escapeHTML(identificacao)}<br><span style="font-size:.7rem;color:var(--app-muted)">${escapeHTML(p.motivo || '')}</span></span><span class="diag-warn">${quando ? escapeHTML(new Date(quando).toLocaleString('pt-BR')) : 'PENDENTE'}</span></div>`;
                }).join('');
            }
        }

        const listaErros = document.getElementById('diagErrosLista');
        const errosLista = Array.isArray(erros) ? erros.slice(0, 5) : [];
        if (listaErros) {
            listaErros.innerHTML = errosLista.length ? errosLista.map(e => `<div class="diag-row"><span><strong>${escapeHTML(e.origem || 'erro')}</strong><br>${escapeHTML(e.mensagem || '')}</span><span>${e.data ? escapeHTML(new Date(e.data).toLocaleString('pt-BR')) : ''}</span></div>`).join('') : '<div class="diag-row"><span>Nenhum erro recente registrado.</span><strong class="diag-ok">OK</strong></div>';
        }

        const midiasOk = integridade.ok && integridadeAtual?.ok !== false;
        const geralOk = midiasOk && swAtivo && pendenciasAtivas.length === 0;
        if (geral) geral.innerHTML = geralOk
            ? '<strong class="diag-ok">✓ Diagnóstico concluído: dados principais íntegros.</strong><div style="font-size:.72rem;color:var(--app-muted);margin-top:4px">Fotos/Blobs referenciados foram verificados sem apagar ou alterar dados.</div>'
            : `<strong class="${midiasOk ? 'diag-warn' : 'diag-error'}">${!midiasOk ? '⚠ Foram encontradas mídias ausentes.' : (pendenciasAtivas.length ? '⚠ Há pendências de salvamento para conferir.' : '⚠ Diagnóstico concluído com atenção.')}</strong><div style="font-size:.72rem;color:var(--app-muted);margin-top:4px">Consulte os detalhes abaixo; o diagnóstico não apaga nem altera relatórios.</div>`;

        ultimoResumoDiagnostico = [
            `Multi-OS Pro v${APP_VERSION}`,
            `Estado: ${estadoAtual}`,
            `Service Worker: ${swAtivo ? 'ativo' : 'sem controle'}`,
            `Armazenamento: ${formatarBytesDiagnostico(uso)}${quota ? ` / ${formatarBytesDiagnostico(quota)}` : ''}`,
            `O.S.: ${historico.length} | Rascunhos: ${rascunhos.length}`,
            `Blobs: ${fotosFisicas} fotos | ${pdfsFisicos} PDFs`,
            `Integridade atual: ${integridadeAtual?.protegidas || 0}/${integridadeAtual?.total || 0} | Histórico/rascunhos: ${integridade.protegidas}/${integridade.total} | faltantes: ${integridade.faltantes.length + (integridadeAtual?.faltantes?.length || 0)}`,
            `Pendências de salvamento: ${pendenciasAtivas.length}`,
            `Erros recentes: ${errosLista.length}`
        ].join('\n');
    } catch (e) {
        console.error('Falha no diagnóstico:', e); registrarErroApp('executarDiagnosticoApp', e);
        if (geral) geral.innerHTML = `<strong class="diag-error">Não foi possível concluir o diagnóstico.</strong><div style="font-size:.72rem;color:var(--app-muted);margin-top:4px">${escapeHTML(e?.message || String(e))}</div>`;
    }
}

async function copiarDiagnosticoApp() {
    if (!ultimoResumoDiagnostico) { await executarDiagnosticoApp(); }
    if (!ultimoResumoDiagnostico) return;
    try {
        if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(ultimoResumoDiagnostico);
        else {
            const ta = document.createElement('textarea'); ta.value = ultimoResumoDiagnostico; ta.style.position = 'fixed'; ta.style.opacity = '0'; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
        }
        mostrarToast('Resumo do diagnóstico copiado.');
    } catch (e) { mostrarToast('Não foi possível copiar o diagnóstico.', true); }
}

function serializarCanonico(valor) {
    if (Array.isArray(valor)) return '[' + valor.map(serializarCanonico).join(',') + ']';
    if (valor && typeof valor === 'object') {
        return '{' + Object.keys(valor).sort().map(k => JSON.stringify(k) + ':' + serializarCanonico(valor[k])).join(',') + '}';
    }
    return JSON.stringify(valor);
}

function dadosParaIntegridade(doc) {
    const copia = { ...doc };
    delete copia.integridade;
    delete copia.dataAtualizacao;
    return copia;
}

async function calcularHashDocumento(doc) {
    if (!globalThis.crypto?.subtle || typeof TextEncoder === 'undefined') return null;
    const bytes = new TextEncoder().encode(serializarCanonico(dadosParaIntegridade(doc)));
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}

async function aplicarIntegridadeDocumento(doc, integridadeAnterior = null) {
    const assinado = !!doc.assinaturaCliente || (!!doc.assinaturaTecnico && Array.isArray(doc.ordens) && doc.ordens.length > 0 && doc.ordens.every(o => o.cbServInterno));
    if (!assinado) { delete doc.integridade; return doc; }
    const hash = await calcularHashDocumento(doc);
    if (!hash) return doc;
    doc.integridade = {
        algoritmo: 'SHA-256', hash,
        seladoEm: integridadeAnterior?.hash === hash && integridadeAnterior?.seladoEm ? integridadeAnterior.seladoEm : new Date().toISOString()
    };
    return doc;
}

async function verificarIntegridadeDocumento(doc) {
    if (!doc?.integridade?.hash) return null; // documento antigo: compatível, ainda sem selo
    const hashAtual = await calcularHashDocumento(doc);
    if (!hashAtual) return null;
    return hashAtual === doc.integridade.hash;
}


function setStatusTelaAcesso(texto = '', erro = false) {
    const el = document.getElementById('loginStatus');
    if (!el) return;
    el.textContent = String(texto || '');
    el.style.color = erro ? '#fca5a5' : '#93c5fd';
}

function mostrarModoTelaAcesso(modo) {
    const carregar = document.getElementById('loginCarregando');
    const entrar = document.getElementById('loginEntrar');
    const criar = document.getElementById('loginCriar');
    const recuperar = document.getElementById('loginRecuperar');
    const estados = [
        [carregar, modo === 'carregando'],
        [entrar, modo === 'entrar'],
        [criar, modo === 'criar'],
        [recuperar, modo === 'recuperar']
    ];
    estados.forEach(([el, ativo]) => {
        if (!el) return;
        el.hidden = !ativo;
        el.classList.toggle('hidden', !ativo);
    });
    setStatusTelaAcesso('');
    setTimeout(() => {
        if (modo === 'entrar') document.getElementById('loginSenha')?.focus();
        if (modo === 'criar') document.getElementById('loginNovaSenha')?.focus();
    }, 80);
}

function mostrarRecuperacaoAcesso(mensagem, permitirCriarComDados = false) {
    mostrarModoTelaAcesso('recuperar');
    const texto = document.getElementById('loginRecuperarTexto');
    if (texto) texto.textContent = mensagem;
    const btn = document.getElementById('loginCriarComDados');
    if (btn) {
        btn.hidden = !permitirCriarComDados;
        btn.classList.toggle('hidden', !permitirCriarComDados);
    }
}

async function tentarRecuperarAcesso() {
    criacaoSenhaComDadosAutorizada = false;
    mostrarModoTelaAcesso('carregando');
    setStatusTelaAcesso('Tentando acessar novamente os dados locais…');
    await new Promise(r => setTimeout(r, 180));
    if (typeof localforage === 'undefined') {
        const recuperouBiblioteca = await garantirLocalforageDisponivel();
        if (recuperouBiblioteca) {
            try { await iniciarBancoPecas(); } catch (_) {}
            try { await carregarLogoDoArmazenamento(); } catch (_) {}
        }
    }
    await inicializarTelaAcesso();
}

function autorizarCriarSenhaComDados() {
    criacaoSenhaComDadosAutorizada = true;
    mostrarModoTelaAcesso('criar');
    setStatusTelaAcesso('Os dados encontrados serão mantidos. Apenas uma nova senha de acesso será criada.', false);
}

async function carregarFotoPerfilAcesso() {
    const img = document.getElementById('loginFotoPreview');
    const placeholder = document.getElementById('loginFotoPlaceholder');
    if (!img || !placeholder || typeof localforage === 'undefined') return;
    try {
        const foto = await localforage.getItem(LOGIN_PROFILE_PHOTO_KEY);
        if (dataUrlImagemSegura(foto)) {
            img.src = foto; img.style.display = 'block'; placeholder.style.display = 'none';
        } else {
            img.removeAttribute('src'); img.style.display = 'none'; placeholder.style.display = 'grid';
        }
    } catch (e) { console.warn('Não foi possível carregar a foto de acesso:', e); }
}

function reduzirFotoPerfilAcesso(dataUrl) {
    return new Promise((resolve, reject) => {
        const imagem = new Image();
        imagem.onload = () => {
            try {
                const max = 640;
                const lado = Math.min(imagem.naturalWidth || imagem.width, imagem.naturalHeight || imagem.height);
                const sx = Math.max(0, ((imagem.naturalWidth || imagem.width) - lado) / 2);
                const sy = Math.max(0, ((imagem.naturalHeight || imagem.height) - lado) / 2);
                const destino = Math.min(max, lado || max);
                const canvas = document.createElement('canvas'); canvas.width = destino; canvas.height = destino;
                const ctx = canvas.getContext('2d');
                if (!ctx) throw new Error('Canvas indisponível');
                ctx.drawImage(imagem, sx, sy, lado, lado, 0, 0, destino, destino);
                resolve(canvas.toDataURL('image/jpeg', 0.82));
            } catch (e) { reject(e); }
        };
        imagem.onerror = () => reject(new Error('Imagem inválida'));
        imagem.src = dataUrl;
    });
}

async function salvarFotoPerfilAcesso(event) {
    const input = event?.target;
    const file = input?.files?.[0];
    if (!file) return;
    try {
        if (!file.type?.startsWith('image/')) throw new Error('Selecione uma imagem válida.');
        if (file.size > 8 * 1024 * 1024) throw new Error('A foto deve ter no máximo 8 MB.');
        const original = await new Promise((resolve, reject) => {
            const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = () => reject(reader.error || new Error('Falha ao ler a foto')); reader.readAsDataURL(file);
        });
        if (!dataUrlImagemSegura(original)) throw new Error('Formato de imagem não suportado.');
        const reduzida = await reduzirFotoPerfilAcesso(original);
        await localforage.setItem(LOGIN_PROFILE_PHOTO_KEY, reduzida);
        await carregarFotoPerfilAcesso();
        setStatusTelaAcesso('Foto salva neste aparelho.');
    } catch (e) {
        console.error('Falha ao salvar foto de acesso:', e);
        setStatusTelaAcesso(e?.message || 'Não foi possível salvar a foto.', true);
    } finally { if (input) input.value = ''; }
}

async function inicializarTelaAcesso() {
    const gate = document.getElementById('loginGate');
    if (!gate) return;
    gate.hidden = false;
    gate.classList.remove('hidden');
    gate.removeAttribute('aria-hidden');
    document.body.classList.add('login-locked');
    mostrarModoTelaAcesso('carregando');
    if (typeof localforage === 'undefined') {
        const recuperouBiblioteca = await garantirLocalforageDisponivel();
        if (!recuperouBiblioteca) {
            mostrarRecuperacaoAcesso('A biblioteca de armazenamento não carregou corretamente. Não crie uma nova senha. Mantenha a internet ligada e toque em Tentar recuperar dados.', false);
            return;
        }
    }
    try {
        await verificarArmazenamentoOperacional(3);
        await carregarFotoPerfilAcesso();
        const resumo = await obterResumoArmazenamentoLocal();
        const guard = lerProtecaoArmazenamentoLocal();
        if (resumo.pinSalvo) {
            gravarProtecaoArmazenamentoLocal({ pinEsperado:true, dadosEsperados:(guard?.dadosEsperados || resumo.dadosExistem), historicoCount:resumo.historicoCount, docsCount:resumo.docsCount, draftsCount:resumo.draftsCount, trashCount:resumo.trashCount });
            mostrarModoTelaAcesso('entrar');
            return;
        }

        // Se este aparelho já tinha senha/dados e agora o banco retornou vazio, NÃO tratamos como primeiro uso.
        if (guard?.pinEsperado || (guard?.dadosEsperados && !resumo.dadosExistem)) {
            mostrarRecuperacaoAcesso('Este aparelho já tinha senha ou O.S. registradas, mas o armazenamento apareceu vazio ou incompleto. Não crie uma nova senha agora. Tente recuperar os dados primeiro.', resumo.dadosExistem);
            return;
        }

        // Dados existentes sem PIN podem ser de uma versão antiga: permitimos criar uma senha sem apagar nada, mas de forma explícita.
        if (resumo.dadosExistem) {
            mostrarRecuperacaoAcesso('Foram encontrados dados de O.S./rascunhos, porém não há senha registrada. Tente recuperar primeiro; se esta instalação nunca teve senha, você pode criar uma nova mantendo os dados.', true);
            return;
        }
        mostrarModoTelaAcesso('criar');
    } catch (e) {
        console.error('Falha ao preparar tela de acesso:', e);
        mostrarRecuperacaoAcesso('O armazenamento local não respondeu corretamente. Nenhum dado será apagado e o aplicativo não permitirá criar uma nova senha até a verificação ser concluída.', false);
        setStatusTelaAcesso('Não foi possível validar o armazenamento agora.', true);
    }
}

function liberarTelaAcesso() {
    const gate = document.getElementById('loginGate');
    if (gate) { gate.hidden = true; gate.classList.add('hidden'); gate.setAttribute('aria-hidden','true'); }
    document.body.classList.remove('login-locked');
    const senha = document.getElementById('loginSenha'); if (senha) senha.value = '';
    const nova = document.getElementById('loginNovaSenha'); if (nova) nova.value = '';
    const conf = document.getElementById('loginConfirmarSenha'); if (conf) conf.value = '';
}

async function entrarTelaAcesso() {
    const digitado = String(document.getElementById('loginSenha')?.value || '').trim();
    if (!digitado) { setStatusTelaAcesso('Digite sua senha.', true); return; }
    try {
        const pinSalvo = await localforage.getItem('app_pin');
        if (!pinSalvo) { mostrarModoTelaAcesso('criar'); return; }
        if (!(await verificarRegistroPin(digitado, pinSalvo))) {
            setStatusTelaAcesso('Senha incorreta. Tente novamente.', true);
            const el = document.getElementById('loginSenha'); if (el) { el.value = ''; el.focus(); }
            return;
        }
        // Compatibilidade: migra PIN antigo em texto simples para o registro protegido atual.
        if (typeof pinSalvo === 'string' || pinSalvo?.v === 1) await localforage.setItem('app_pin', await criarRegistroPin(digitado));
        await solicitarPersistenciaArmazenamento();
        await atualizarProtecaoArmazenamentoConhecido({ pinEsperado:true });
        liberarTelaAcesso();
    } catch (e) {
        console.error('Falha ao validar senha inicial:', e);
        setStatusTelaAcesso('Não foi possível validar a senha agora.', true);
    }
}

async function criarSenhaTelaAcesso() {
    const senha = String(document.getElementById('loginNovaSenha')?.value || '').trim();
    const confirmar = String(document.getElementById('loginConfirmarSenha')?.value || '').trim();
    if (!/^\d{4,12}$/.test(senha)) { setStatusTelaAcesso('Use uma senha numérica de 4 a 12 dígitos.', true); return; }
    if (senha !== confirmar) { setStatusTelaAcesso('As duas senhas não coincidem.', true); return; }
    try {
        // Evita substituir silenciosamente uma senha que tenha aparecido entre a abertura e a confirmação.
        await verificarArmazenamentoOperacional(2);
        const existente = await localforage.getItem('app_pin');
        if (existente) { mostrarModoTelaAcesso('entrar'); setStatusTelaAcesso('Já existe uma senha neste aparelho. Digite-a para entrar.', true); return; }
        const guard = lerProtecaoArmazenamentoLocal();
        if (guard?.pinEsperado && !criacaoSenhaComDadosAutorizada) {
            mostrarRecuperacaoAcesso('Este aparelho já tinha uma senha. A criação de outra foi bloqueada para evitar mascarar uma falha de armazenamento.', false);
            return;
        }
        await localforage.setItem('app_pin', await criarRegistroPin(senha));
        await solicitarPersistenciaArmazenamento();
        await atualizarProtecaoArmazenamentoConhecido({ pinEsperado:true });
        criacaoSenhaComDadosAutorizada = false;
        liberarTelaAcesso();
        mostrarToast('Senha de acesso criada e salva neste aparelho.');
    } catch (e) {
        console.error('Falha ao criar senha inicial:', e);
        setStatusTelaAcesso('Não foi possível guardar a senha.', true);
    }
}

function bytesParaBase64(bytes) {
    let bin = ''; for (const b of bytes) bin += String.fromCharCode(b); return btoa(bin);
}
function base64ParaBytes(str) {
    const bin = atob(str); const out = new Uint8Array(bin.length); for (let i=0;i<bin.length;i++) out[i]=bin.charCodeAt(i); return out;
}
async function criarRegistroPin(pin) {
    if (!globalThis.crypto?.subtle) return { v: 1, legado: String(pin) };
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iteracoes = 120000;
    const baseKey = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits({ name:'PBKDF2', salt, iterations:iteracoes, hash:'SHA-256' }, baseKey, 256);
    return { v: 2, algoritmo:'PBKDF2-SHA256', iteracoes, salt:bytesParaBase64(salt), hash:bytesParaBase64(new Uint8Array(bits)) };
}
async function verificarRegistroPin(pin, registro) {
    if (typeof registro === 'string') return pin === registro; // compatibilidade v65 e anteriores
    if (registro?.v === 1 && typeof registro.legado === 'string') return pin === registro.legado;
    if (!registro || registro.v !== 2 || !globalThis.crypto?.subtle) return false;
    const salt = base64ParaBytes(registro.salt); const esperado = base64ParaBytes(registro.hash);
    const baseKey = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
    const bits = new Uint8Array(await crypto.subtle.deriveBits({ name:'PBKDF2', salt, iterations:Number(registro.iteracoes)||120000, hash:'SHA-256' }, baseKey, 256));
    if (bits.length !== esperado.length) return false;
    let diff = 0; for (let i=0;i<bits.length;i++) diff |= bits[i] ^ esperado[i]; return diff === 0;
}

function blobParaDataUrl(blob) {
    return new Promise((resolve, reject) => {
        if (!(blob instanceof Blob)) return reject(new Error('Blob inválido'));
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(reader.error || new Error('Falha ao converter arquivo'));
        reader.readAsDataURL(blob);
    });
}

async function salvarBlobMidia(prefixo, blob, rastrearSessao = true, documentoIdRastreio = documentoAtualId) {
    if (typeof localforage === 'undefined' || !(blob instanceof Blob)) return null;
    const mediaId = novoIdLocal();
    const chave = `${prefixo}${mediaId}`;
    const docIdSeguro = idLocalSeguro(String(documentoIdRastreio || '')) ? String(documentoIdRastreio) : String(documentoAtualId || '');
    try {
        await localforage.setItem(chave, blob);
        const teste = await localforage.getItem(chave);
        if (!(teste instanceof Blob) || teste.size !== blob.size) throw new Error('Navegador não preservou o Blob corretamente');
        await registrarMetaMidia(chave, { tipo: prefixo === MEDIA_PHOTO_PREFIX ? 'foto' : (prefixo === MEDIA_PDF_PREFIX ? 'pdf' : 'midia'), documentoId: docIdSeguro, orfaoDesde: null });
        if (rastrearSessao) midiasCriadasSessao.set(chave, docIdSeguro);
        return mediaId;
    } catch (e) {
        try { await localforage.removeItem(chave); await localforage.removeItem(chaveMetaMidia(chave)); } catch (_) {}
        console.warn('Blob não pôde ser guardado; será usado formato legado Base64.', e);
        return null;
    }
}

async function obterBlobMidia(prefixo, mediaId) {
    if (!mediaId || typeof localforage === 'undefined') return null;
    try {
        const blob = await localforage.getItem(`${prefixo}${mediaId}`);
        return blob instanceof Blob ? blob : null;
    } catch (e) {
        console.error('Falha ao ler mídia:', e);
        return null;
    }
}

async function verificarIntegridadeMidiasDocumento(doc, opcoes = {}) {
    const resultado = {
        contexto: String(opcoes.contexto || 'documento'),
        documentoId: String(doc?.id || ''),
        total: 0,
        protegidas: 0,
        faltantes: [],
        verificadaEm: new Date().toISOString(),
        ok: true
    };
    if (!doc || !Array.isArray(doc.ordens)) return resultado;

    for (let oi = 0; oi < doc.ordens.length; oi++) {
        const ordem = doc.ordens[oi] || {};
        const nomeOs = String(ordem.osNum || '').trim() || `posição ${oi + 1}`;
        const fotos = Array.isArray(ordem.fotos) ? ordem.fotos : [];
        for (let fi = 0; fi < fotos.length; fi++) {
            const foto = fotos[fi] || {};
            resultado.total++;
            let ok = false;
            if (foto.mediaId) {
                const blob = await obterBlobMidia(MEDIA_PHOTO_PREFIX, foto.mediaId);
                ok = blob instanceof Blob && blob.size > 0;
            } else if (foto.b64) {
                ok = dataUrlImagemSegura(foto.b64);
            }
            if (ok) resultado.protegidas++;
            else resultado.faltantes.push(`Foto ${fi + 1} da O.S. ${nomeOs}`);
        }

        if (ordem.anexoMediaId || ordem.anexoBase64) {
            resultado.total++;
            let ok = false;
            if (ordem.anexoMediaId) {
                const blob = await obterBlobMidia(MEDIA_PDF_PREFIX, ordem.anexoMediaId);
                ok = blob instanceof Blob && blob.size > 0;
            } else if (ordem.anexoBase64) {
                ok = dataUrlPdfSegura(ordem.anexoBase64);
            }
            if (ok) resultado.protegidas++;
            else resultado.faltantes.push(`PDF anexo da O.S. ${nomeOs}`);
        }
    }
    resultado.ok = resultado.faltantes.length === 0;
    if (opcoes.registrar && typeof localforage !== 'undefined') {
        try { await localforage.setItem('diagnostico_ultima_integridade_midias_v93', resultado); } catch (_) {}
    }
    return resultado;
}

function criarSnapshotMidiasFormulario() {
    const doc = { id:String(documentoAtualId || ''), ordens:[] };
    document.querySelectorAll('.os-bloco').forEach(b => {
        const id = b.getAttribute('data-id');
        const ordem = {
            osNum: getVal('osNum', id),
            anexoMediaId: document.getElementById(`anexoMediaId_${id}`)?.value || null,
            anexoBase64: document.getElementById(`anexoBase64_${id}`)?.value || null,
            fotos: []
        };
        b.querySelectorAll('.foto-item').forEach(fItem => {
            const mediaId = fItem.querySelector('.foto-media-id')?.value || '';
            const b64 = fItem.querySelector('.foto-b64')?.value || '';
            ordem.fotos.push(mediaId ? { mediaId } : { b64 });
        });
        doc.ordens.push(ordem);
    });
    return doc;
}

async function verificarIntegridadeMidiasAtual(forcar = false) {
    if (typeof localforage === 'undefined' || !document.querySelector('.os-bloco')) return null;
    const agora = Date.now();
    if (!forcar && ultimoResultadoIntegridadeMidias && agora - ultimaVerificacaoMidiasTs < 7000) return ultimoResultadoIntegridadeMidias;
    try {
        const doc = criarSnapshotMidiasFormulario();
        const anterior = ultimoResultadoIntegridadeMidias;
        const resultado = await verificarIntegridadeMidiasDocumento(doc, { contexto: 'formulario_atual', registrar: true });
        ultimaVerificacaoMidiasTs = Date.now();
        ultimoResultadoIntegridadeMidias = resultado;
        atualizarIndicadorIntegridadeMidias(resultado);
        const chaveAnterior = anterior?.ok === false ? anterior.faltantes.join('|') : '';
        const chaveAtual = resultado.ok ? '' : resultado.faltantes.join('|');
        if (!resultado.ok && chaveAtual !== chaveAnterior) registrarErroApp('integridadeMidiasAtual', new Error(resultado.faltantes.join(' | ')));
        return resultado;
    } catch (e) {
        console.error('Falha ao verificar integridade das mídias:', e);
        registrarErroApp('verificarIntegridadeMidiasAtual', e);
        const falha = { ok:false, total:0, protegidas:0, faltantes:['Não foi possível verificar as mídias.'] };
        atualizarIndicadorIntegridadeMidias(falha);
        return falha;
    }
}

function agendarVerificacaoIntegridadeAtual(atrasoMs = 900, forcar = false) {
    if (integridadeMidiasTimer) clearTimeout(integridadeMidiasTimer);
    integridadeMidiasTimer = setTimeout(() => {
        integridadeMidiasTimer = null;
        void verificarIntegridadeMidiasAtual(forcar);
    }, Math.max(0, atrasoMs));
}

async function verificarIntegridadeTodasMidias() {
    const resumo = { documentos:0, rascunhos:0, total:0, protegidas:0, faltantes:[], ok:true };
    if (typeof localforage === 'undefined') { resumo.ok = false; resumo.faltantes.push('Armazenamento local indisponível.'); return resumo; }
    const vistos = new Set();
    const verificar = async (doc, tipo) => {
        if (!doc?.id || !Array.isArray(doc.ordens)) return;
        const chave = `${tipo}:${doc.id}`;
        if (vistos.has(chave)) return;
        vistos.add(chave);
        const r = await verificarIntegridadeMidiasDocumento(doc, { contexto: tipo, registrar:false });
        if (tipo === 'historico') resumo.documentos++; else resumo.rascunhos++;
        resumo.total += r.total; resumo.protegidas += r.protegidas;
        r.faltantes.forEach(x => resumo.faltantes.push(`${tipo === 'historico' ? 'Histórico' : 'Rascunho'} ${doc.id}: ${x}`));
    };

    const hist = await obterHistoricoSalvo();
    for (const meta of hist) {
        if (!idLocalSeguro(String(meta?.id || ''))) continue;
        const doc = await localforage.getItem(`os_doc_${meta.id}`);
        if (!doc) resumo.faltantes.push(`Documento ${meta.id} não pôde ser lido.`);
        else await verificar(doc, 'historico');
    }
    const drafts = await listarRascunhosPersistentes();
    for (const d of drafts) await verificar(d, 'rascunho');
    resumo.ok = resumo.faltantes.length === 0;
    try { await localforage.setItem('diagnostico_integridade_completa_v93', { ...resumo, verificadaEm:new Date().toISOString() }); } catch (_) {}
    return resumo;
}


async function criarThumbnailBlob(blobFonte) {
    if (!(blobFonte instanceof Blob) || !String(blobFonte.type || '').startsWith('image/')) return null;
    let bitmap = null;
    let objectUrl = null;
    try {
        let width = 0, height = 0, fonte = null;
        if (typeof createImageBitmap === 'function') {
            bitmap = await createImageBitmap(blobFonte);
            width = bitmap.width; height = bitmap.height; fonte = bitmap;
        } else {
            objectUrl = URL.createObjectURL(blobFonte);
            fonte = await new Promise((resolve, reject) => {
                const img = new Image(); img.onload = () => resolve(img); img.onerror = reject; img.src = objectUrl;
            });
            width = fonte.naturalWidth || fonte.width; height = fonte.naturalHeight || fonte.height;
        }
        if (!width || !height || !fonte) return null;
        const fator = Math.min(1, FOTO_THUMB_MAX_DIM / Math.max(width, height));
        const w = Math.max(1, Math.round(width * fator)), h = Math.max(1, Math.round(height * fator));
        const canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h;
        const ctx = canvas.getContext('2d', { alpha: false }); if (!ctx) return null;
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); ctx.drawImage(fonte, 0, 0, w, h);
        const thumb = await canvasParaBlobJPEG(canvas, FOTO_THUMB_JPEG_QUALIDADE);
        canvas.width = 1; canvas.height = 1;
        return thumb;
    } catch (e) {
        console.warn('Thumbnail não pôde ser criado:', e);
        return null;
    } finally {
        try { bitmap?.close?.(); } catch (_) {}
        if (objectUrl) try { URL.revokeObjectURL(objectUrl); } catch (_) {}
    }
}

async function garantirThumbnailFoto(mediaId, blobFonte = null) {
    if (!mediaId || typeof localforage === 'undefined') return null;
    const chaveThumb = thumbKeyPorMediaId(mediaId);
    try {
        const existente = await localforage.getItem(chaveThumb);
        if (existente instanceof Blob && existente.size > 0) return existente;
    } catch (_) {}
    if (thumbnailsEmCriacao.has(mediaId)) return null;
    thumbnailsEmCriacao.add(mediaId);
    try {
        const fonte = blobFonte instanceof Blob ? blobFonte : await obterBlobMidia(MEDIA_PHOTO_PREFIX, mediaId);
        if (!(fonte instanceof Blob)) return null;
        const thumb = await criarThumbnailBlob(fonte);
        if (!(thumb instanceof Blob)) return null;
        await localforage.setItem(chaveThumb, thumb);
        await registrarMetaMidia(chaveThumb, { tipo: 'thumbnail', documentoId: documentoAtualId, orfaoDesde: null });
        return thumb;
    } catch (e) {
        console.warn('Falha ao guardar thumbnail:', e);
        return null;
    } finally { thumbnailsEmCriacao.delete(mediaId); }
}

function agendarThumbnailFoto(mediaId, blobFonte = null) {
    if (!mediaId) return;
    const executar = () => { void garantirThumbnailFoto(mediaId, blobFonte); };
    if (typeof requestIdleCallback === 'function') requestIdleCallback(executar, { timeout: 1500 }); else setTimeout(executar, 100);
}

async function obterBlobPreviewFoto(mediaId) {
    if (!mediaId || typeof localforage === 'undefined') return null;
    try {
        const thumb = await localforage.getItem(thumbKeyPorMediaId(mediaId));
        if (thumb instanceof Blob && String(thumb.type || '').startsWith('image/')) return { blob: thumb, thumbnail: true };
    } catch (_) {}
    const principal = await obterBlobMidia(MEDIA_PHOTO_PREFIX, mediaId);
    if (principal) agendarThumbnailFoto(mediaId, principal);
    return principal ? { blob: principal, thumbnail: false } : null;
}

function idsMidiaDocumento(doc) {
    const refs = new Set();
    if (!doc || !Array.isArray(doc.ordens)) return refs;
    doc.ordens.forEach(ordem => {
        if (ordem?.anexoMediaId) refs.add(`${MEDIA_PDF_PREFIX}${ordem.anexoMediaId}`);
        if (Array.isArray(ordem?.fotos)) ordem.fotos.forEach(f => { if (f?.mediaId) refs.add(`${MEDIA_PHOTO_PREFIX}${f.mediaId}`); });
    });
    return refs;
}

async function limparMidiasRemovidasDoDocumento(documentoAnterior, documentoNovo) {
    const antigas = idsMidiaDocumento(documentoAnterior);
    const novas = idsMidiaDocumento(documentoNovo);
    const docIdNovo = String(documentoNovo?.id || '');

    // v84: antes de apagar qualquer Blob, reconstrói as referências de TODO o app:
    // histórico, lixeira, rascunhos (inclusive legado) e formulário atualmente aberto.
    // Se essa leitura falhar, não apaga nada: na dúvida, preserva os dados.
    let refsSeguras;
    try {
        refsSeguras = await coletarReferenciasMidiaSeguras();
    } catch (e) {
        console.warn('Limpeza imediata de mídias cancelada por segurança; nenhuma mídia foi apagada:', e);
        registrarErroApp('limparMidiasRemovidasDoDocumento', e);
        return;
    }

    for (const chave of antigas) {
        if (!novas.has(chave) && !refsSeguras.has(chave)) {
            try { await removerChaveMidiaComRelacionados(chave); } catch (e) { console.warn('Não foi possível limpar mídia antiga:', e); }
        }
    }

    // Só trata mídias criadas pela O.S. que está sendo salva. Mídias de outros
    // documentos/rascunhos permanecem intocadas, mesmo que tenham sido criadas
    // na mesma sessão do aplicativo.
    for (const [chave, documentoIdCriacao] of Array.from(midiasCriadasSessao.entries())) {
        if (String(documentoIdCriacao || '') !== docIdNovo) continue;
        if (novas.has(chave)) {
            midiasCriadasSessao.delete(chave);
            continue;
        }
        if (!refsSeguras.has(chave)) {
            await removerChaveMidiaComRelacionados(chave);
        }
    }
}

async function prepararDocumentoParaBackup(doc) {
    const docCompleto = await completarDadosCriticosDocumento(doc);
    const copia = typeof structuredClone === 'function' ? structuredClone(docCompleto) : JSON.parse(JSON.stringify(docCompleto));
    if (!Array.isArray(copia?.ordens)) return copia;
    for (const ordem of copia.ordens) {
        if (Array.isArray(ordem.fotos)) {
            for (const foto of ordem.fotos) {
                if (foto?.mediaId && !foto.b64) {
                    const blob = await obterBlobMidia(MEDIA_PHOTO_PREFIX, foto.mediaId);
                    if (!blob) throw new Error('Uma foto da O.S. não foi encontrada no armazenamento. Backup cancelado para evitar arquivo incompleto.');
                    foto.b64 = await blobParaDataUrl(blob);
                }
                delete foto.mediaId;
            }
        }
        if (ordem.anexoMediaId && !ordem.anexoBase64) {
            const blob = await obterBlobMidia(MEDIA_PDF_PREFIX, ordem.anexoMediaId);
            if (!blob) throw new Error('Um PDF anexo da O.S. não foi encontrado no armazenamento. Backup cancelado para evitar arquivo incompleto.');
            ordem.anexoBase64 = await blobParaDataUrl(blob);
        }
        delete ordem.anexoMediaId;
    }
    if (copia.integridade?.hash) {
        const hashBackup = await calcularHashDocumento(copia);
        if (hashBackup) copia.integridade = { ...copia.integridade, algoritmo: 'SHA-256', hash: hashBackup };
    }
    return copia;
}

function dependenciasPdfDisponiveis(incluirPdfJs = false) {
    const baseOk = !!(window.jspdf?.jsPDF && window.PDFLib?.PDFDocument);
    const pdfJsOk = !incluirPdfJs || typeof pdfjsLib !== 'undefined';
    return baseOk && pdfJsOk;
}

function dataUrlImagemSegura(valor) {
    return typeof valor === 'string' && /^data:image\/(?:png|jpe?g|webp);base64,[a-z0-9+/=\r\n]+$/i.test(valor);
}

function chaveDadosCriticosDocumento(id) {
    return idLocalSeguro(String(id || '')) ? `${CRITICAL_DOC_PREFIX}${id}` : null;
}

function extrairDadosCriticosDocumento(doc) {
    return {
        id: String(doc?.id || ''),
        placaVeiculo: String(doc?.placaVeiculo || '').trim().toUpperCase(),
        totalKm: String(doc?.totalKm || '').trim(),
        assinaturaTecnico: dataUrlImagemSegura(doc?.assinaturaTecnico) ? doc.assinaturaTecnico : null,
        assinaturaCliente: dataUrlImagemSegura(doc?.assinaturaCliente) ? doc.assinaturaCliente : null,
        dataAtualizacao: String(doc?.dataAtualizacao || '')
    };
}

function dadosCriticosIguais(a, b) {
    const x = extrairDadosCriticosDocumento(a);
    const y = extrairDadosCriticosDocumento(b);
    return x.id === y.id
        && x.placaVeiculo === y.placaVeiculo
        && x.totalKm === y.totalKm
        && x.assinaturaTecnico === y.assinaturaTecnico
        && x.assinaturaCliente === y.assinaturaCliente;
}

async function salvarSnapshotCriticoDocumento(doc) {
    if (typeof localforage === 'undefined') throw new Error('Armazenamento indisponível para proteger KM/assinaturas.');
    const chave = chaveDadosCriticosDocumento(doc?.id);
    if (!chave) throw new Error('ID inválido para proteger KM/assinaturas.');
    const snapshot = extrairDadosCriticosDocumento(doc);
    snapshot.salvoEm = new Date().toISOString();
    await localforage.setItem(chave, snapshot);
    const confirmado = await localforage.getItem(chave);
    if (!confirmado || !dadosCriticosIguais(snapshot, confirmado)) {
        throw new Error('A confirmação de KM/assinaturas falhou.');
    }
    return snapshot;
}

async function completarDadosCriticosDocumento(doc) {
    if (!doc || typeof doc !== 'object') return doc;
    const completo = { ...doc };
    const fontes = [];
    if (typeof localforage !== 'undefined' && idLocalSeguro(String(doc.id || ''))) {
        const chave = chaveDadosCriticosDocumento(doc.id);
        let snapshot = null;
        try {
            snapshot = chave ? await localforage.getItem(chave) : null;
            if (snapshot) fontes.push(snapshot);
        } catch (_) {}

        // Se já existe snapshot v117, ele é a referência oficial inclusive para campos
        // deliberadamente limpos. Fontes legadas só entram quando ainda não há snapshot.
        if (!snapshot) {
            try {
                const draft = await localforage.getItem(`draft_doc_${doc.id}`);
                if (draft?.id === doc.id) fontes.push(draft);
            } catch (_) {}
            try {
                const legado = await localforage.getItem('draft_os');
                if (String(legado?.id || '') === String(doc.id)) fontes.push(legado);
            } catch (_) {}
            try {
                const backupLegado = await localforage.getItem('historico_os_backup_pre_meta_v66');
                if (Array.isArray(backupLegado)) {
                    const antigo = backupLegado.find(item => String(item?.id || '') === String(doc.id));
                    if (antigo) fontes.push(antigo);
                }
            } catch (_) {}
        }
    }

    for (const fonte of fontes) {
        if (!completo.placaVeiculo && fonte?.placaVeiculo) completo.placaVeiculo = fonte.placaVeiculo;
        if (!completo.totalKm && fonte?.totalKm) completo.totalKm = fonte.totalKm;
        if (!dataUrlImagemSegura(completo.assinaturaTecnico) && dataUrlImagemSegura(fonte?.assinaturaTecnico)) completo.assinaturaTecnico = fonte.assinaturaTecnico;
        if (!dataUrlImagemSegura(completo.assinaturaCliente) && dataUrlImagemSegura(fonte?.assinaturaCliente)) completo.assinaturaCliente = fonte.assinaturaCliente;
    }
    if (!completo.totalKm && (completo.kmSaida || completo.kmChegada)) {
        completo.totalKm = calcularKmTotalLegado(completo.kmSaida, completo.kmChegada);
    }
    return completo;
}

function dataUrlPdfSegura(valor) {
    if (typeof valor !== 'string') return false;
    const match = /^data:(?:application\/pdf|application\/octet-stream)?;base64,([a-z0-9+/=\r\n]+)$/i.exec(valor);
    if (!match) return false;
    try { return atob(match[1].replace(/\s/g, '').slice(0, 16)).startsWith('%PDF-'); } catch (e) { return false; }
}

function definirNomeAnexo(id, nome = '') {
    const el = document.getElementById(`anexoNome_${id}`);
    if (!el) return;
    el.replaceChildren();
    const icone = document.createElement('span');
    icone.setAttribute('aria-hidden', 'true');
    icone.textContent = '✓ ';
    const texto = document.createElement('span');
    let nomeLimpo = String(nome || '').replace(/^Anexado:\s*/i, '').trim();
    if (/^Anexado$/i.test(nomeLimpo)) nomeLimpo = '';
    texto.textContent = nomeLimpo ? `Anexado: ${nomeLimpo}` : 'Anexado';
    el.append(icone, texto);
    el.classList.remove('hidden');
}

let promptDeInstalacao = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); promptDeInstalacao = e; });

async function acionarInstalacaoApp() {
    if (promptDeInstalacao) { promptDeInstalacao.prompt(); promptDeInstalacao = null; } 
    else { alert("Instalação automática não disponível. Adicione manualmente ao ecrã principal usando o menu do seu navegador."); }
}

const TEMA_APP_KEY = 'multi_os_theme';

function aplicarTemaApp(tema, persistir = false) {
    const temaFinal = tema === 'dark' ? 'dark' : 'light';
    document.documentElement.dataset.theme = temaFinal;
    if (persistir) {
        try { localStorage.setItem(TEMA_APP_KEY, temaFinal); } catch (_) {}
    }
    const iconeLua = document.getElementById('themeIconMoon');
    const iconeSol = document.getElementById('themeIconSun');
    const botao = document.getElementById('themeToggleButton');
    const escuro = temaFinal === 'dark';
    if (iconeLua) iconeLua.classList.toggle('hidden', escuro);
    if (iconeSol) iconeSol.classList.toggle('hidden', !escuro);
    if (botao) {
        botao.setAttribute('aria-label', escuro ? 'Ativar modo claro' : 'Ativar modo escuro');
        botao.title = escuro ? 'Mudar para modo claro' : 'Mudar para modo escuro';
    }
    const metaTema = document.querySelector('meta[name="theme-color"]');
    if (metaTema) metaTema.setAttribute('content', '#111827');
}

function inicializarTemaApp() {
    let tema = document.documentElement.dataset.theme || 'light';
    try {
        const salvo = localStorage.getItem(TEMA_APP_KEY);
        if (salvo === 'dark' || salvo === 'light') tema = salvo;
    } catch (_) {}
    aplicarTemaApp(tema, false);
}

function alternarTemaApp() {
    const atual = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
    aplicarTemaApp(atual === 'dark' ? 'light' : 'dark', true);
}

async function atualizarIndicadorArmazenamento() {
    const elText = document.getElementById('storage-text'); const elBar = document.getElementById('storage-bar');
    if (navigator.storage && navigator.storage.estimate) {
        try {
            const { usage, quota } = await navigator.storage.estimate();
            const percent = Math.min((usage / quota) * 100, 100);
            const usedMB = (usage / 1024 / 1024).toFixed(1); const totalGB = (quota / 1024 / 1024 / 1024).toFixed(2);
            if(elText) elText.textContent = `${usedMB} MB de ~${totalGB} GB`;
            if(elBar) { elBar.style.width = `${percent}%`; elBar.className = `h-2 rounded-full transition-all duration-500 ${percent > 80 ? 'bg-red-500' : 'bg-blue-500'}`; }
        } catch(e) {}
    }
}

async function carregarLogoDoArmazenamento() {
    try {
        const logoSalvo = await localforage.getItem('oficialLogoApp');
        if (logoSalvo && dataUrlImagemSegura(logoSalvo)) {
            logoImgData = logoSalvo; logoImgFormat = (logoSalvo.includes('image/jpeg') || logoSalvo.includes('image/jpg')) ? 'JPEG' : 'PNG';
            const img = new Image(); img.src = logoSalvo;
            img.onload = () => {
                imgObject = img;
                if(document.getElementById('headerLogo')) document.getElementById('headerLogo').src = logoSalvo;
                if(document.getElementById('headerLogoContainer')) document.getElementById('headerLogoContainer').classList.remove('hidden');
                const previewHistorico = document.getElementById('historicoLogoPreview');
                if (previewHistorico) { previewHistorico.src = logoSalvo; previewHistorico.style.display = 'block'; }
            };
        }
    } catch(e) { console.error('Erro logo:', e); }
}

async function lerLogotipo(event) {
    const file = event.target.files[0];
    if (file) {
        if (!file.type.startsWith('image/')) { mostrarToast('Selecione uma imagem válida para o logótipo.', true); event.target.value = ''; return; }
        if (file.size > 5 * 1024 * 1024) { mostrarToast('O logótipo deve ter no máximo 5 MB.', true); event.target.value = ''; return; }
        const reader = new FileReader();
        reader.onload = async function(e) { try { if (!dataUrlImagemSegura(e.target.result)) throw new Error('Formato inválido'); await localforage.setItem('oficialLogoApp', e.target.result); await carregarLogoDoArmazenamento(); mostrarToast('Logótipo atualizado!'); } catch(err) { console.error(err); mostrarToast('Não foi possível guardar o logótipo.', true); } };
        reader.onerror = () => mostrarToast('Não foi possível ler o logótipo.', true);
        reader.readAsDataURL(file);
    }
    event.target.value = '';
}

function gerarMetadadosResumo(doc) {
    const ordens = Array.isArray(doc?.ordens) ? doc.ordens : [];
    const primeira = ordens[0] || {};
    const valoresUnicos = (campo) => [...new Set(ordens.map(o => String(o?.[campo] || '').trim()).filter(Boolean))];
    const datasServico = [];
    ordens.forEach(o => {
        [o?.dt, o?.dtInicio, o?.dtFim].forEach(v => { if (dataISOValida(String(v || ''))) datasServico.push(String(v)); });
        if (Array.isArray(o?.diasExternos)) o.diasExternos.forEach(d => {
            if (dataISOValida(String(d?.data || ''))) datasServico.push(String(d.data));
        });
    });
    const datasServicoUnicas = [...new Set(datasServico)].sort();
    const totalFotos = ordens.reduce((s, o) => s + (Array.isArray(o?.fotos) ? o.fotos.length : 0), 0);
    const totalPecas = ordens.reduce((s, o) => s + (Array.isArray(o?.pecas) ? o.pecas.filter(p => p && (p.q || p.n || p.c)).length : 0), 0);
    const totalChecklists = ordens.reduce((s, o) => s + (o?.checklist?.modeloId ? 1 : 0), 0);
    const totalAnexosPdf = ordens.reduce((s, o) => s + (o?.anexoMediaId || o?.anexoBase64 ? 1 : 0), 0);
    return {
        metaVersao: 109,
        id: doc.id, dataAtualizacao: doc.dataAtualizacao,
        clienteEmpresa: primeira.cliente || 'Desconhecido', nomeClienteFinal: doc.nomeClienteFinal || 'Desconhecido',
        tecnicoResumo: String(doc.tecnico || '').trim(),
        osNumResumo: primeira.osNum || 'Sem OS', equipamentoResumo: primeira.equipamento || '',
        clientesPesquisa: valoresUnicos('cliente').join(' | '),
        osNumsPesquisa: valoresUnicos('osNum').join(' | '),
        equipamentosPesquisa: valoresUnicos('equipamento').join(' | '),
        seriesPesquisa: valoresUnicos('serie').join(' | '),
        opsPesquisa: valoresUnicos('op').join(' | '),
        datasServico: datasServicoUnicas,
        dataServicoInicio: datasServicoUnicas[0] || '', dataServicoFim: datasServicoUnicas[datasServicoUnicas.length - 1] || '',
        totalOrdens: ordens.length, totalFotos, totalPecas, totalChecklists, totalAnexosPdf
    };
}

async function garantirMetadadosHistoricoV94(historicoMeta) {
    if (!Array.isArray(historicoMeta) || !historicoMeta.length) return Array.isArray(historicoMeta) ? historicoMeta : [];
    let alterou = false;
    const atualizado = [];
    for (const meta of historicoMeta) {
        if (!meta || !idLocalSeguro(String(meta.id || ''))) continue;
        if (Number(meta.metaVersao || 0) >= 109) { atualizado.push(meta); continue; }
        const doc = await localforage.getItem(`os_doc_${meta.id}`);
        if (doc?.ordens) { atualizado.push(gerarMetadadosResumo(doc)); alterou = true; }
        else atualizado.push(meta);
    }
    if (alterou) {
        try { await gravarHistoricoSalvo(atualizado); }
        catch (e) { console.warn('Não foi possível atualizar os metadados avançados do Histórico:', e); }
    }
    return atualizado;
}

async function reconstruirHistoricoAPartirDocumentos(chaves = null) {
    const keys = Array.isArray(chaves) ? chaves : await localforage.keys();
    const docKeys = keys.filter(k => k.startsWith('os_doc_'));
    if (!docKeys.length) return [];
    const metas = [];
    for (const chave of docKeys) {
        let doc;
        try { doc = await localforage.getItem(chave); }
        catch (e) { throw new Error(`Recuperação do Histórico adiada: não foi possível ler ${chave}.`, { cause: e }); }
        if (!doc || !Array.isArray(doc.ordens) || !doc.ordens.length || !idLocalSeguro(String(doc.id || ''))) continue;
        metas.push(gerarMetadadosResumo(doc));
    }
    if (!metas.length) return [];
    metas.sort((a,b) => String(b.dataAtualizacao || '').localeCompare(String(a.dataAtualizacao || '')));
    await localforage.setItem('historico_os_recovery_v105', metas);
    await localforage.setItem('historico_os', metas);
    gravarProtecaoArmazenamentoLocal({ dadosEsperados:true, historicoCount:metas.length, docsCount:docKeys.length });
    console.warn(`Índice do Histórico reconstruído automaticamente a partir de ${metas.length} documento(s).`);
    return metas;
}

async function obterHistoricoSalvo() {
    if (typeof localforage === 'undefined') throw new Error('Armazenamento local indisponível.');
    await verificarArmazenamentoOperacional(2);
    let h = null;
    let ultimoErro = null;
    for (let tentativa = 0; tentativa < 3; tentativa++) {
        try { h = await localforage.getItem('historico_os'); ultimoErro = null; break; }
        catch (e) { ultimoErro = e; await new Promise(r => setTimeout(r, 100 * (tentativa + 1))); }
    }
    if (ultimoErro) throw ultimoErro;

    const guard = lerProtecaoArmazenamentoLocal();
    if (h === null || h === undefined || (Array.isArray(h) && h.length === 0)) {
        const keys = await localforage.keys();
        const docKeys = keys.filter(k => k.startsWith('os_doc_'));
        if (docKeys.length) {
            const recuperado = await reconstruirHistoricoAPartirDocumentos(keys);
            if (recuperado.length) return recuperado;
        }
        if (Number(guard?.historicoCount || 0) > 0) {
            throw new Error('O Histórico retornou vazio inesperadamente. A tela foi protegida para não substituir os dados por uma lista vazia.');
        }
        if (h === null || h === undefined) return [];
    }
    if (!Array.isArray(h)) throw new Error('Índice do histórico possui formato inválido.');
    if (h.length > 0 && h[0]?.ordens) {
        // Migração antiga protegida: guarda uma cópia do índice antes de converter.
        await localforage.setItem('historico_os_backup_pre_meta_v66', h);
        const novoMeta = [];
        for (const doc of h) {
            if (!doc || !idLocalSeguro(String(doc.id || ''))) continue;
            await localforage.setItem(`os_doc_${doc.id}`, doc);
            novoMeta.push(gerarMetadadosResumo(doc));
        }
        await localforage.setItem('historico_os', novoMeta);
        gravarProtecaoArmazenamentoLocal({ dadosEsperados:novoMeta.length > 0 || !!guard?.dadosEsperados, historicoCount:novoMeta.length, docsCount:novoMeta.length });
        return novoMeta;
    }
    gravarProtecaoArmazenamentoLocal({ dadosEsperados:h.length > 0 || !!guard?.dadosEsperados, historicoCount:h.length });
    return h;
}

async function gravarHistoricoSalvo(historicoMeta) {
    try {
        if (!Array.isArray(historicoMeta)) throw new Error('Índice inválido');
        await verificarArmazenamentoOperacional(2);
        const anterior = await localforage.getItem('historico_os');
        if (Array.isArray(anterior)) await localforage.setItem('historico_os_recovery_v66', anterior);
        await localforage.setItem('historico_os', historicoMeta);
        const confirmado = await localforage.getItem('historico_os');
        if (!Array.isArray(confirmado) || confirmado.length !== historicoMeta.length) throw new Error('Confirmação do índice do Histórico falhou.');
        await atualizarProtecaoArmazenamentoConhecido({ historicoCount:historicoMeta.length });
        return true;
    } catch(e) {
        console.error('Falha ao gravar histórico:', e); registrarErroApp('gravarHistoricoSalvo', e); return false;
    }
}

function mostrarToast(mensagem, isErro = false) {
    const toast = document.getElementById('toast'); const msg = document.getElementById('toastMsg');
    if (!toast || !msg) return;
    if (toastTimeoutId) { clearTimeout(toastTimeoutId); toastTimeoutId = null; }
    msg.textContent = String(mensagem || '');
    if(isErro) { toast.classList.remove('bg-gray-900'); toast.classList.add('bg-red-600'); }
    else { toast.classList.remove('bg-red-600'); toast.classList.add('bg-gray-900'); }
    toast.classList.remove('opacity-0', 'translate-y-4');
    toastTimeoutId = setTimeout(() => {
        toast.classList.add('opacity-0', 'translate-y-4');
        toastTimeoutId = null;
    }, 4000);
}

async function abrirAbaHistoricoSegura() {
    // v96: a senha já é validada na abertura do aplicativo; o Histórico não pede uma segunda senha.
    await switchTab('historico');
}
async function salvarNovoPin() {
    const novoPin = document.getElementById('inputNovoPin').value.trim();
    if(!/^\d{4,12}$/.test(novoPin)) { mostrarToast('Use um PIN numérico de 4 a 12 dígitos.', true); return; }
    try {
        await localforage.setItem('app_pin', await criarRegistroPin(novoPin));
        document.getElementById('modalCriarPin').classList.add('hidden'); switchTab('historico'); mostrarToast('PIN registado com proteção reforçada!');
    } catch(e) { console.error(e); mostrarToast('Não foi possível guardar o PIN.', true); }
}
async function validarPinAcesso() {
    const digitado = document.getElementById('inputDigitarPin').value.trim();
    try {
        const pinSalvo = await localforage.getItem('app_pin');
        if (await verificarRegistroPin(digitado, pinSalvo)) {
            // Migra PIN em texto simples de versões antigas sem exigir redefinição.
            if (typeof pinSalvo === 'string') await localforage.setItem('app_pin', await criarRegistroPin(digitado));
            document.getElementById('modalDigitarPin').classList.add('hidden'); switchTab('historico');
        } else { mostrarToast('PIN incorreto!', true); document.getElementById('inputDigitarPin').value = ''; }
    } catch(e) { console.error(e); mostrarToast('Não foi possível validar o PIN.', true); }
}

function abrirModalExportar() { document.getElementById('inputNomeBackup').value = `Backup_MultiOS_${dataLocalISO()}`; document.getElementById('modalExportar').classList.remove('hidden'); }
function fecharModalExportar() { document.getElementById('modalExportar').classList.add('hidden'); }
async function confirmarExportacao() {
    try {
        let inputNome = document.getElementById('inputNomeBackup').value.trim() || `Backup_${dataLocalISO()}`;
        const historicoMeta = await obterHistoricoSalvo();
        const backupCompleto = { tipo: 'multi-os-backup', versaoFormato: 3, versaoApp: APP_VERSION, exportadoEm: new Date().toISOString(), historicoOS: [], bancoHoras: registosBancoHoras || [] };
        for (const meta of historicoMeta) {
            const docFull = await localforage.getItem(`os_doc_${meta.id}`);
            if (!docFull) throw new Error(`Documento indexado não encontrado: ${meta.id}. Backup cancelado para evitar arquivo incompleto.`);
            backupCompleto.historicoOS.push(await prepararDocumentoParaBackup(docFull));
        }
        const blob = new Blob([JSON.stringify(backupCompleto, null, 2)], { type: 'application/json' });
        if (blob.size > 100 * 1024 * 1024 && !confirm(`O backup tem ${(blob.size/1024/1024).toFixed(1)} MB e pode demorar para abrir em celulares. Deseja baixar mesmo assim?`)) return;
        if(urlDownloadGerado) URL.revokeObjectURL(urlDownloadGerado); urlDownloadGerado = URL.createObjectURL(blob);
        inputNome = inputNome.replace(/[\/:*?"<>|]+/g, '_').slice(0, 100) || `Backup_${dataLocalISO()}`;
        const a = document.createElement('a'); a.href = urlDownloadGerado; a.download = `${inputNome}.json`; document.body.appendChild(a); a.click(); document.body.removeChild(a);
        fecharModalExportar(); mostrarToast('Backup Exportado!');
    } catch(e) { console.error('Falha ao exportar backup:', e); registrarErroApp('confirmarExportacao', e); mostrarToast('Não foi possível exportar o backup. Nenhum dado foi apagado.', true); }
}
function validarEstruturaDocumento(doc) {
    if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return false;
    if (!idLocalSeguro(String(doc.id || '')) || !Array.isArray(doc.ordens)) return false;
    return doc.ordens.every(ordem => {
        if (!ordem || typeof ordem !== 'object' || Array.isArray(ordem)) return false;
        if (ordem.pecas !== undefined) {
            if (!Array.isArray(ordem.pecas)) return false;
            if (!ordem.pecas.every(p => p && typeof p === 'object' && !Array.isArray(p))) return false;
        }
        if (ordem.fotos !== undefined) {
            if (!Array.isArray(ordem.fotos)) return false;
            if (!ordem.fotos.every(f => f && typeof f === 'object' && !Array.isArray(f))) return false;
        }
        if (ordem.diasExternos !== undefined) {
            if (!Array.isArray(ordem.diasExternos)) return false;
            if (!ordem.diasExternos.every(d => d && typeof d === 'object' && !Array.isArray(d))) return false;
        }
        return true;
    });
}

function validarDocumentoBackup(doc) {
    if (!validarEstruturaDocumento(doc)) return false;
    return doc.ordens.every(ordem => {
        if (!ordem || typeof ordem !== 'object' || Array.isArray(ordem)) return false;
        if (ordem.fotos !== undefined && !Array.isArray(ordem.fotos)) return false;
        if (ordem.pecas !== undefined && !Array.isArray(ordem.pecas)) return false;
        if (ordem.diasExternos !== undefined) {
            if (!Array.isArray(ordem.diasExternos)) return false;
            if (!ordem.diasExternos.every(d => d && typeof d === 'object' && !Array.isArray(d)
                && (!d.data || dataISOValida(d.data))
                && (!d.chegada || horaValida(d.chegada))
                && (!d.inicio || horaValida(d.inicio))
                && (!d.fim || horaValida(d.fim)))) return false;
        }
        if (ordem.anexoBase64 && !dataUrlPdfSegura(ordem.anexoBase64)) return false;
        if (ordem.anexoMediaId && !ordem.anexoBase64) return false;
        if (Array.isArray(ordem.fotos) && !ordem.fotos.every(f => f && typeof f === 'object' && (!f.b64 || dataUrlImagemSegura(f.b64)) && (!f.mediaId || !!f.b64))) return false;
        return true;
    });
}

function horaValida(valor) {
    return /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(String(valor || ''));
}

function dataISOValida(valor) {
    const s = String(valor || '');
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    if (!m) return false;
    const ano = Number(m[1]), mes = Number(m[2]), dia = Number(m[3]);
    const d = new Date(Date.UTC(ano, mes - 1, dia));
    return d.getUTCFullYear() === ano && d.getUTCMonth() === mes - 1 && d.getUTCDate() === dia;
}

function validarRegistoBancoHoras(reg) {
    return !!(reg && typeof reg === 'object' && idLocalSeguro(String(reg.id || '')) && dataISOValida(reg.data) && horaValida(reg.chegada) && horaValida(reg.saida) && Number.isFinite(Number(reg.balancoFinal)));
}

function validarRegistoBancoHorasLegado(reg) {
    // Somente para dados já existentes no aparelho: preserva exatamente a tolerância das versões antigas.
    // Novas entradas e importações usam validarRegistoBancoHoras (estrito).
    return !!(reg && typeof reg === 'object' && idLocalSeguro(String(reg.id || '')) && /^\d{4}-\d{2}-\d{2}$/.test(String(reg.data || '')) && /^\d{2}:\d{2}$/.test(String(reg.chegada || '')) && /^\d{2}:\d{2}$/.test(String(reg.saida || '')) && Number.isFinite(Number(reg.balancoFinal)));
}

function normalizarBackupImportado(importados) {
    if (Array.isArray(importados)) return { historicoOS: importados, bancoHoras: [] };
    if (!importados || typeof importados !== 'object' || !Array.isArray(importados.historicoOS) || !Array.isArray(importados.bancoHoras)) return null;
    return { historicoOS: importados.historicoOS, bancoHoras: importados.bancoHoras };
}

function importarBackupJSON(event) {
    const file = event.target.files[0]; if(!file) return;
    if (file.size > BACKUP_IMPORT_MAX_BYTES && !confirm(`Este backup tem ${(file.size/1024/1024).toFixed(1)} MB e pode consumir muita memória no celular. Deseja tentar importar mesmo assim?`)) {
        event.target.value = ''; return;
    }
    const reader = new FileReader();
    reader.onload = async function(e) {
        let rollbackDocs = new Map(); let historicoAnterior = null; let bancoHorasAnterior = null;
        try {
            const normalizado = normalizarBackupImportado(JSON.parse(e.target.result));
            if (!normalizado || !normalizado.historicoOS.every(validarDocumentoBackup) || !normalizado.bancoHoras.every(validarRegistoBancoHoras)) throw new Error('Estrutura inválida');

            const ids = new Set();
            for (const doc of normalizado.historicoOS) {
                if (ids.has(doc.id)) throw new Error('IDs duplicados no backup');
                ids.add(doc.id);
            }

            historicoAnterior = await obterHistoricoSalvo();
            bancoHorasAnterior = Array.isArray(registosBancoHoras) ? [...registosBancoHoras] : [];
            for (const doc of normalizado.historicoOS) rollbackDocs.set(doc.id, await localforage.getItem(`os_doc_${doc.id}`));

            const novoHistorico = [...historicoAnterior];
            for (const doc of normalizado.historicoOS) {
                await localforage.setItem(`os_doc_${doc.id}`, doc);
                if (typeof salvarSnapshotCriticoDocumento === 'function') await salvarSnapshotCriticoDocumento(doc);
                const meta = gerarMetadadosResumo(doc); const idx = novoHistorico.findIndex(m => m.id === doc.id);
                if(idx >= 0) novoHistorico[idx] = meta; else novoHistorico.unshift(meta);
            }
            if (!await gravarHistoricoSalvo(novoHistorico)) throw new Error('Falha ao gravar índice');

            const novoBancoHoras = [...bancoHorasAnterior];
            for (const reg of normalizado.bancoHoras) {
                const normalizadoReg = sanitizarRegistoBancoHoras({ ...reg, balancoFinal: Number(reg.balancoFinal) });
                const idx = novoBancoHoras.findIndex(r => r.id === normalizadoReg.id);
                if (idx >= 0) novoBancoHoras[idx] = normalizadoReg; else novoBancoHoras.push(normalizadoReg);
            }
            if (normalizado.bancoHoras.length > 0) await localforage.setItem('banco_horas_data', novoBancoHoras);
            registosBancoHoras = novoBancoHoras;
            await carregarHistorico(); mostrarToast('Backup importado e validado!');
        } catch(err) {
            console.error('Erro ao importar backup:', err);
            const falhasRollback = [];
            for (const [id, antigo] of rollbackDocs) {
                try {
                    if (antigo === null || antigo === undefined) await localforage.removeItem(`os_doc_${id}`); else await localforage.setItem(`os_doc_${id}`, antigo);
                } catch (rollbackErr) { falhasRollback.push(`O.S. ${id}`); console.error('Falha ao restaurar documento anterior:', rollbackErr); }
            }
            if (historicoAnterior) {
                try { await localforage.setItem('historico_os', historicoAnterior); }
                catch (rollbackErr) { falhasRollback.push('Histórico'); console.error('Falha ao restaurar índice anterior:', rollbackErr); }
            }
            if (bancoHorasAnterior) {
                registosBancoHoras = bancoHorasAnterior;
                try { await localforage.setItem('banco_horas_data', bancoHorasAnterior); }
                catch (rollbackErr) { falhasRollback.push('Banco de Horas'); console.error('Falha ao restaurar Banco de Horas anterior:', rollbackErr); }
            }
            if (falhasRollback.length) mostrarToast(`Backup inválido ou importação incompleta; houve falha ao restaurar parte dos dados anteriores (${falhasRollback.join(', ')}).`, true);
            else mostrarToast('Backup inválido ou importação incompleta. Nenhum dado novo foi mantido.', true);
        }
    };
    reader.onerror = () => mostrarToast('Não foi possível ler o ficheiro de backup.', true);
    reader.readAsText(file); event.target.value = '';
}
async function obterLixeiraOS() {
    const l = await localforage.getItem('lixeira_os');
    return Array.isArray(l) ? l : [];
}

async function moverDocumentoParaLixeira(id) {
    if (!idLocalSeguro(String(id))) throw new Error('ID inválido');
    const historicoMeta = await obterHistoricoSalvo();
    const doc = await localforage.getItem(`os_doc_${id}`);
    if (!doc) throw new Error('Documento não encontrado');
    const lixeiraAnterior = await obterLixeiraOS();
    const metaOriginal = historicoMeta.find(m => m.id === id) || gerarMetadadosResumo(doc);
    const metaLixeira = { ...metaOriginal, excluidoEm: new Date().toISOString() };
    const novaLixeira = [metaLixeira, ...lixeiraAnterior.filter(m => m.id !== id)];

    // Primeiro cria as cópias recuperáveis; só depois retira do histórico ativo.
    await localforage.setItem(`trash_os_doc_${id}`, doc);
    await localforage.setItem('lixeira_os', novaLixeira);
    if (!await gravarHistoricoSalvo(historicoMeta.filter(d => d.id !== id))) throw new Error('Falha ao atualizar histórico');
    await localforage.removeItem(`os_doc_${id}`);
}

async function abrirLixeira() { document.getElementById('modalLixeira')?.classList.remove('hidden'); await carregarLixeira(); }
function fecharLixeira() { document.getElementById('modalLixeira')?.classList.add('hidden'); }
async function carregarLixeira() {
    const list = document.getElementById('lixeiraList'); if (!list) return;
    try {
        const itens = (await obterLixeiraOS()).filter(m => m && idLocalSeguro(String(m.id || '')));
        if (!itens.length) { list.innerHTML = '<div class="p-6 text-center text-gray-500">A lixeira está vazia.</div>'; return; }
        list.innerHTML = itens.map(m => `<div class="p-4 border border-gray-200 rounded-xl bg-white flex flex-col sm:flex-row gap-3 sm:items-center sm:justify-between"><div><div class="font-black text-gray-900">${escapeHTML(m.clienteEmpresa || m.nomeClienteFinal || 'Desconhecido')}</div><div class="text-xs text-gray-500">OS #${escapeHTML(m.osNumResumo || 'N/A')} • excluída ${m.excluidoEm ? new Date(m.excluidoEm).toLocaleString('pt-BR') : ''}</div></div><div class="flex gap-2"><button onclick="restaurarDocumentoLixeira('${m.id}')" class="px-3 py-2 bg-blue-600 text-white rounded-lg text-xs font-bold">Restaurar</button><button onclick="apagarDocumentoDefinitivo('${m.id}')" class="px-3 py-2 bg-red-50 text-red-700 border border-red-200 rounded-lg text-xs font-bold">Excluir definitivamente</button></div></div>`).join('');
    } catch(e) { console.error(e); list.innerHTML = '<div class="p-6 text-center text-red-600">Não foi possível abrir a lixeira.</div>'; }
}
async function restaurarDocumentoLixeira(id) {
    try {
        const doc = await localforage.getItem(`trash_os_doc_${id}`); if (!doc) throw new Error('Documento da lixeira não encontrado');
        const hist = await obterHistoricoSalvo(); const meta = gerarMetadadosResumo(doc);
        await localforage.setItem(`os_doc_${id}`, doc);
        if (!await gravarHistoricoSalvo([meta, ...hist.filter(m => m.id !== id)])) throw new Error('Falha ao restaurar índice');
        const lix = await obterLixeiraOS(); await localforage.setItem('lixeira_os', lix.filter(m => m.id !== id)); await localforage.removeItem(`trash_os_doc_${id}`);
        await carregarLixeira(); await carregarHistorico(); mostrarToast('OS restaurada da lixeira.');
    } catch(e) { console.error(e); mostrarToast('Não foi possível restaurar a OS.', true); }
}
async function apagarDocumentoDefinitivo(id) {
    if (!idLocalSeguro(String(id)) || !confirm('Excluir definitivamente esta OS da lixeira? Esta ação não pode ser desfeita.')) return;
    const lix = await obterLixeiraOS();
    try {
        const docTrash = await localforage.getItem(`trash_os_doc_${id}`);
        const refsProtegidas = new Set();
        const adicionarRefs = doc => { if (doc) for (const chave of idsMidiaDocumento(doc)) refsProtegidas.add(chave); };
        // O mesmo documento pode continuar como rascunho. Nesse caso suas mídias NÃO podem ser apagadas.
        try { adicionarRefs(await localforage.getItem(`draft_doc_${id}`)); } catch (_) {}
        try { adicionarRefs(await localforage.getItem('draft_os')); } catch (_) {}
        // Em navegadores reais, protege também qualquer outra O.S./rascunho que porventura referencie a mesma mídia.
        if (typeof localforage.keys === 'function') {
            try {
                const keys = await localforage.keys();
                for (const chave of keys) {
                    if (chave === `trash_os_doc_${id}`) continue;
                    if (!(chave.startsWith('os_doc_') || chave.startsWith('draft_doc_') || chave === 'draft_os')) continue;
                    try { adicionarRefs(await localforage.getItem(chave)); } catch (_) {}
                }
            } catch (_) {}
        }

        await localforage.setItem('lixeira_os', lix.filter(m => m.id !== id));
        try {
            if (docTrash) {
                for (const chave of idsMidiaDocumento(docTrash)) {
                    if (!refsProtegidas.has(chave)) await removerChaveMidiaComRelacionados(chave);
                }
            }
            await localforage.removeItem(`trash_os_doc_${id}`);
            const chaveCritica = typeof chaveDadosCriticosDocumento === 'function' ? chaveDadosCriticosDocumento(id) : null;
            if (chaveCritica) await localforage.removeItem(chaveCritica);
        } catch(e) { await localforage.setItem('lixeira_os', lix); throw e; }
        await carregarLixeira(); mostrarToast('OS excluída definitivamente.'); agendarLimpezaMidiasOrfas(800);
    } catch(e) { console.error(e); mostrarToast('Falha ao excluir definitivamente. A entrada da lixeira foi preservada quando possível.', true); }
}

async function limparTodoHistorico() {
    if(!confirm('Mover TODAS as O.S. para a Lixeira? Elas poderão ser restauradas depois.')) return;
    try {
        const historicoMeta = await obterHistoricoSalvo();
        const idsMovidos = new Set(historicoMeta.map(meta => meta.id));
        for (const meta of [...historicoMeta]) await moverDocumentoParaLixeira(meta.id);
        // Não apaga um rascunho atual que ainda nem fazia parte do histórico.
        if (idsMovidos.has(documentoAtualId)) await iniciarNovaOS(true);
        await carregarHistorico(); mostrarToast('Histórico movido para a Lixeira.');
    } catch(e) { console.error(e); registrarErroApp('limparTodoHistorico', e); mostrarToast('A operação foi interrompida para evitar perda de dados.', true); }
}

function atualizarZoomPdf() {
    const wrapper = document.getElementById('pdfPagesWrapper'); const container = document.getElementById('pdfRenderContainer'); if (!wrapper || !container) return;
    const isDesktop = window.innerWidth > 600; const paddingLateral = isDesktop ? 48 : 16; const safeWidth = Math.max(240, container.clientWidth - paddingLateral);
    const baseWidth = isDesktop ? Math.min(768, safeWidth) : safeWidth;
    const largura = Math.max(120, baseWidth * currentZoom);
    wrapper.style.setProperty('--pdf-page-width', `${largura}px`);
    wrapper.querySelectorAll('.pdf-preview-page').forEach(p => { p.style.width = `${largura}px`; });
    wrapper.querySelectorAll('canvas').forEach(c => { c.style.height = 'auto'; c.style.display = 'block'; c.style.maxWidth = 'none'; c.style.width = `${largura}px`; });
    if(document.getElementById('zoomText')) document.getElementById('zoomText').innerText = Math.round(currentZoom * 100) + '%';
}

function aplicarZoomPdf(novoZoom, focoClientX = null, focoClientY = null, zoomAnterior = currentZoom) {
    const container = document.getElementById('pdfRenderContainer');
    if (!container) return;
    const limite = Math.min(Math.max(novoZoom, 0.5), 4);
    const rect = container.getBoundingClientRect();
    const viewportX = focoClientX == null ? container.clientWidth / 2 : focoClientX - rect.left;
    const viewportY = focoClientY == null ? container.clientHeight / 2 : focoClientY - rect.top;
    const conteudoX = container.scrollLeft + viewportX;
    const conteudoY = container.scrollTop + viewportY;
    const ratio = zoomAnterior > 0 ? limite / zoomAnterior : 1;
    currentZoom = limite;
    atualizarZoomPdf();
    requestAnimationFrame(() => {
        container.scrollLeft = Math.max(0, conteudoX * ratio - viewportX);
        container.scrollTop = Math.max(0, conteudoY * ratio - viewportY);
    });
}

function zoomInPdf() { aplicarZoomPdf(currentZoom + 0.25); }
function zoomOutPdf() { aplicarZoomPdf(currentZoom - 0.25); }

function resizeCanvasSeguro(canvas, pad, skipRestore = false) {
    if(!canvas) return; let dataURL = null; if(!skipRestore && pad && !pad.isEmpty()) dataURL = pad.toDataURL(); 
    const ratio = Math.max(window.devicePixelRatio || 1, 1);
    const width = canvas.offsetWidth || canvas.parentElement.offsetWidth || 300; const height = canvas.offsetHeight || canvas.parentElement.offsetHeight || 150;
    canvas.width = width * ratio; canvas.height = height * ratio;
    const ctx = canvas.getContext("2d"); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.scale(ratio, ratio);
    if (pad) pad.clear(); if(!skipRestore && dataURL && pad) pad.fromDataURL(dataURL); 
}

function bloquearMultiTouch(canvas) {
    if(!canvas) return;
    const blockSecondary = (e) => { if ((e.type.startsWith('pointer') && !e.isPrimary) || (e.touches && e.touches.length > 1)) { e.stopImmediatePropagation(); e.preventDefault(); } };
    canvas.addEventListener('pointerdown', blockSecondary, { capture: true, passive: false }); canvas.addEventListener('pointermove', blockSecondary, { capture: true, passive: false }); canvas.addEventListener('touchstart', blockSecondary, { capture: true, passive: false }); canvas.addEventListener('touchmove', blockSecondary, { capture: true, passive: false });
}

async function salvarNomeTecnicoBh() {
    const val = document.getElementById('bh_nome_tecnico').value;
    try { await localforage.setItem('bh_nome_tecnico_salvo', val); } catch(e) { console.error(e); mostrarToast('Não foi possível guardar o nome do técnico.', true); }
}

function configurarGestosPreviewPDF() {
    const modal = document.getElementById('modalPreviewPDF');
    const pdfContainer = document.getElementById('pdfRenderContainer');
    if (!modal || !pdfContainer || modal.dataset.gestosProtegidos === '1') return;
    modal.dataset.gestosProtegidos = '1';

    // v103: qualquer gesto de zoom que COMEÇAR fora do documento é bloqueado.
    // Isso mantém cabeçalho/botões estáveis e evita o zoom nativo da página inteira.
    const foraDaFolha = (target) => !(target instanceof Element) || !target.closest('#pdfRenderContainer');
    const bloquearMultiTouchForaDoPdf = (e) => {
        if (e.touches && e.touches.length > 1 && foraDaFolha(e.target)) e.preventDefault();
    };
    modal.addEventListener('touchstart', bloquearMultiTouchForaDoPdf, { capture:true, passive:false });
    modal.addEventListener('touchmove', bloquearMultiTouchForaDoPdf, { capture:true, passive:false });

    // Safari/iOS expõe eventos gesture*. Em outros navegadores esses listeners são inofensivos.
    ['gesturestart','gesturechange','gestureend'].forEach(tipo => {
        modal.addEventListener(tipo, (e) => { if (foraDaFolha(e.target)) e.preventDefault(); }, { capture:true, passive:false });
    });

    // Pinch/trackpad com Ctrl fora da folha não deve alterar o zoom do navegador.
    modal.addEventListener('wheel', (e) => {
        if (e.ctrlKey && foraDaFolha(e.target)) e.preventDefault();
    }, { capture:true, passive:false });
}

document.addEventListener("DOMContentLoaded", async () => {
    inicializarTemaApp();
    await solicitarPersistenciaArmazenamento();
    await iniciarBancoPecas(); // Inicializa o banco de dados e atualiza as HTML datalists
    
    if (typeof localforage !== 'undefined') await carregarLogoDoArmazenamento();
    await inicializarTelaAcesso();
    
    const cTec = document.getElementById('canvasTecnico'); const cCli = document.getElementById('canvasCliente'); const cExp = document.getElementById('canvasExpandido');
    if (typeof SignaturePad !== 'undefined') {
        if(cTec) padTecnico = new SignaturePad(cTec, signatureOptions); 
        if(cCli) padCliente = new SignaturePad(cCli, signatureOptions); 
        if(cExp) padExpandido = new SignaturePad(cExp, signatureOptions);
    }
    
    bloquearMultiTouch(cTec);
    bloquearMultiTouch(cCli);
    bloquearMultiTouch(cExp);
    
    if (typeof ResizeObserver !== 'undefined') {
        const observer = new ResizeObserver(() => {
            if (!document.getElementById('novaOs').classList.contains('hidden')) { resizeCanvasSeguro(cTec, padTecnico); resizeCanvasSeguro(cCli, padCliente); }
        });
        if(cTec && cTec.parentElement) observer.observe(cTec.parentElement);
    }
    
    window.addEventListener('resize', () => {
        if (!document.getElementById('novaOs').classList.contains('hidden')) { resizeCanvasSeguro(cTec, padTecnico); resizeCanvasSeguro(cCli, padCliente); }
    });

    configurarGestosPreviewPDF();
    const pdfContainer = document.getElementById('pdfRenderContainer');
    if(pdfContainer) {
        pdfContainer.addEventListener('touchstart', function(e) {
            if (e.touches.length !== 2) return;
            const [a, b] = e.touches;
            startDist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1;
            startZoom = currentZoom;
            const rect = pdfContainer.getBoundingClientRect();
            pinchStartViewportX = ((a.clientX + b.clientX) / 2) - rect.left;
            pinchStartViewportY = ((a.clientY + b.clientY) / 2) - rect.top;
            pinchStartScrollLeft = pdfContainer.scrollLeft;
            pinchStartScrollTop = pdfContainer.scrollTop;
        }, {passive: true});
        pdfContainer.addEventListener('touchmove', function(e) {
            if (e.touches.length !== 2 || !startDist) return;
            e.preventDefault();
            const [a, b] = e.touches;
            const dist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1;
            const novoZoom = Math.min(Math.max(0.5, startZoom * (dist / startDist)), 4);
            const ratio = novoZoom / startZoom;
            currentZoom = novoZoom;
            atualizarZoomPdf();
            pdfContainer.scrollLeft = Math.max(0, (pinchStartScrollLeft + pinchStartViewportX) * ratio - pinchStartViewportX);
            pdfContainer.scrollTop = Math.max(0, (pinchStartScrollTop + pinchStartViewportY) * ratio - pinchStartViewportY);
        }, {passive: false});
        const finalizarPinch = () => { startDist = 0; startZoom = currentZoom; };
        pdfContainer.addEventListener('touchend', finalizarPinch, {passive: true});
        pdfContainer.addEventListener('touchcancel', finalizarPinch, {passive: true});
    }

    // v115: montar a O.S. inicial não é uma edição do técnico.
    // A lista de dias externos cria o primeiro dia automaticamente; durante a inicialização
    // isso deve ocorrer em modo de restauração para não gerar um rascunho fantasma.
    const restaurandoAntesDaInicializacao = restaurandoDocumento;
    restaurandoDocumento = true;
    try {
        adicionarBlocoOS();
        atualizarVisibilidadeCamposPorBloco();
    } finally {
        restaurandoDocumento = restaurandoAntesDaInicializacao;
    }
    formularioSujo = false;
    cancelarAutoSavePendente();
    atualizarIndicadorRascunho('Nova O.S. — ainda não salva', 'edicao');

    const recuperouCamera = await verificarRetornoCapturaPendente();
    if (!recuperouCamera) await verificarRascunhoPendente();

    const formOs = document.getElementById('osForm');
    if(formOs) {
        formOs.addEventListener('input', () => {
            if (!restaurandoDocumento) marcarFormularioAlterado();
        });
    }
    const kmTotalCampo = document.getElementById('kmTotal');
    if (kmTotalCampo) {
        kmTotalCampo.addEventListener('input', () => {
            if (!restaurandoDocumento) kmTotalAlteradoPeloUsuario = true;
        });
    }

    const hHoje = dataLocalISO(); const bhDataEl = document.getElementById('bh_data'); if(bhDataEl) bhDataEl.value = hHoje;
    const mesAtual = hHoje.slice(0, 7); const bhMesInicio = document.getElementById('bh_mes_inicio'); if(bhMesInicio) bhMesInicio.value = mesAtual; const bhMesFim = document.getElementById('bh_mes_fim'); if(bhMesFim) bhMesFim.value = mesAtual;
    
    if (typeof localforage !== 'undefined') {
        try {
            const nomeSalvo = await localforage.getItem('bh_nome_tecnico_salvo'); if (nomeSalvo && document.getElementById('bh_nome_tecnico')) document.getElementById('bh_nome_tecnico').value = nomeSalvo;
            const horasSalvas = await localforage.getItem('banco_horas_data');
            if (Array.isArray(horasSalvas)) {
                const tinhaDadosVeiculo = horasSalvas.some(r => r && ('placaVeiculo' in r || 'kmSaida' in r || 'kmChegada' in r || 'totalKm' in r));
                registosBancoHoras = horasSalvas.filter(validarRegistoBancoHorasLegado).map(r => sanitizarRegistoBancoHoras({...r, balancoFinal: Number(r.balancoFinal)}));
                if (tinhaDadosVeiculo) await persistirBancoHorasSeguro(registosBancoHoras);
            }
        } catch(e) { console.error('Falha ao carregar banco de horas:', e); registrarErroApp('carregarBancoHoras', e); mostrarToast('Falha ao ler o banco de horas. Nenhum dado foi substituído.', true); }
    } else {
        mostrarToast('Armazenamento local indisponível. Salvar e histórico não funcionarão nesta sessão.', true);
    }

    if (typeof localforage !== 'undefined') agendarLimpezaMidiasOrfas(4500);
});

function formularioTemConteudoUtilParaRascunho() {
    const gerais = ['tecnico','nomeClienteFinal','cargo','setor','placaVeiculo','kmTotal'];
    if (gerais.some(id => String(document.getElementById(id)?.value || '').trim())) return true;
    if ((padTecnico && !padTecnico.isEmpty()) || (padCliente && !padCliente.isEmpty())) return true;

    return [...document.querySelectorAll('.os-bloco')].some(bloco => {
        const id = bloco.getAttribute('data-id');
        const campos = ['cliente','osNum','equipamento','modelo','serie','tag','op','descricao'];
        if (campos.some(campo => String(document.getElementById(`${campo}_${id}`)?.value || '').trim())) return true;

        if ([...bloco.querySelectorAll('.peca-row-item input')].some(el => String(el.value || '').trim())) return true;
        if (bloco.querySelector('.foto-item')) return true;
        if (String(document.getElementById(`anexoMediaId_${id}`)?.value || '').trim() || String(document.getElementById(`anexoBase64_${id}`)?.value || '').trim()) return true;
        if (String(document.getElementById(`checklistData_${id}`)?.value || '').trim()) return true;

        const horarios = [
            `hc_${id}`, `hi_${id}`, `hs_${id}`, `hiInterno_${id}`, `hfInterno_${id}`
        ];
        if (horarios.some(campoId => String(document.getElementById(campoId)?.value || '').trim())) return true;
        if ([...bloco.querySelectorAll('.dia-externo-row input[type="time"]')].some(el => String(el.value || '').trim())) return true;

        const naturezaExtra = ['cbOrcamento','cbInstalacao','cbServExterno','cbGarantia','cbMontagemSala','cbContrato','cbQualificacao','cbServicoGarantia'];
        if (naturezaExtra.some(chave => document.getElementById(`${chave}_${id}`)?.checked)) return true;
        if (!document.getElementById(`cbServInterno_${id}`)?.checked) return true;
        return false;
    });
}

// Ao Android colocar a PWA em segundo plano, tenta preservar apenas trabalho realmente iniciado.
document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && formularioSujo && typeof localforage !== 'undefined' && document.querySelector('.os-bloco') && formularioTemConteudoUtilParaRascunho()) {
        try { void salvarRascunhoPersistente(recolherDadosDoFormulario(), true).catch(() => {}); } catch (_) {}
    }
});

function atualizarIndicadorRascunho(texto, estado = 'rascunho') {
    const indicador = document.getElementById('autoSaveIndicator');
    if (!indicador) return;
    indicador.textContent = texto || '';
    indicador.dataset.estado = estado;
    indicador.dataset.state = estado;
    indicador.title = estado === 'historico'
        ? 'Esta O.S. foi gravada oficialmente no Histórico.'
        : (estado === 'erro'
            ? 'O trabalho precisa de atenção: houve falha de proteção/salvamento.'
            : (estado === 'edicao'
                ? 'Existem alterações que ainda aguardam o próximo rascunho automático.'
                : 'Rascunho local de segurança; ainda não é o salvamento oficial no Histórico.'));
}

function atualizarIndicadorIntegridadeMidias(resultado = null) {
    const indicador = document.getElementById('mediaIntegrityIndicator');
    if (!indicador) return;
    if (!resultado) { indicador.textContent = 'Mídias: aguardando'; indicador.dataset.state = 'rascunho'; return; }
    if (resultado.total === 0) { indicador.textContent = 'Mídias: nenhuma'; indicador.dataset.state = 'ok'; indicador.title = 'Nenhuma foto ou anexo foi adicionado nesta O.S.'; return; }
    if (resultado.ok) {
        indicador.textContent = `Mídias protegidas: ${resultado.protegidas}/${resultado.total}`;
        indicador.dataset.state = 'ok';
        indicador.title = 'Todas as fotos e anexos referenciados foram encontrados no armazenamento local.';
    } else {
        indicador.textContent = `ATENÇÃO: ${resultado.faltantes.length} mídia(s) ausente(s)`;
        indicador.dataset.state = 'erro';
        indicador.title = resultado.faltantes.slice(0, 3).join(' • ');
    }
}

async function atualizarEstadoSalvamentoAtual() {
    if (formularioSujo) { atualizarIndicadorRascunho('Alterações aguardando proteção', 'edicao'); return; }
    if (typeof localforage === 'undefined' || !idLocalSeguro(String(documentoAtualId || ''))) { atualizarIndicadorRascunho('Nova O.S. — ainda não salva', 'edicao'); return; }
    try {
        const [salvo, draft] = await Promise.all([
            localforage.getItem(`os_doc_${documentoAtualId}`),
            obterRascunhoDocumento(documentoAtualId)
        ]);
        const tsSalvo = Date.parse(salvo?.dataAtualizacao || '') || 0;
        const tsDraft = Date.parse(draft?.dataAtualizacao || '') || 0;
        if (draft && (!salvo || tsDraft > tsSalvo)) atualizarIndicadorRascunho('Rascunho protegido', 'rascunho');
        else if (salvo) atualizarIndicadorRascunho('O.S. salva no Histórico', 'historico');
        else if (draft) atualizarIndicadorRascunho('Rascunho protegido', 'rascunho');
        else atualizarIndicadorRascunho('Nova O.S. — ainda não salva', 'edicao');
    } catch (_) { atualizarIndicadorRascunho('Estado de salvamento não confirmado', 'erro'); }
}

async function protegerRascunhoAtualAntesDeValidar() {
    if (typeof localforage === 'undefined' || !document.querySelector('.os-bloco')) return false;
    try {
        const dados = recolherDadosDoFormulario();
        await salvarRascunhoPersistente(dados, true);
        atualizarIndicadorRascunho(`Rascunho protegido: ${new Date().toLocaleTimeString('pt-BR')}`, 'rascunho');
        agendarVerificacaoIntegridadeAtual(150, true);
        return true;
    } catch (e) {
        console.error('Falha ao proteger rascunho antes da validação:', e);
        registrarErroApp('protegerRascunhoAntesValidar', e);
        atualizarIndicadorRascunho('Falha ao proteger rascunho', 'erro');
        return false;
    }
}

async function autoSalvarRascunho(forcar = false) {
    timeoutRascunho = null;
    const clientePreenchido = document.querySelector('[id^="cliente_"]')?.value.trim();
    const novaOs = document.getElementById('novaOs');
    const bloqueado = document.getElementById('lockStatus')?.textContent?.includes('BLOQUEADO');
    if (typeof localforage === 'undefined' || restaurandoDocumento || salvamentoManualEmAndamento || !novaOs || (!forcar && novaOs.classList.contains('hidden')) || (!forcar && bloqueado) || (!forcar && !clientePreenchido)) return false;
    try {
        const dados = recolherDadosDoFormulario();
        await salvarRascunhoPersistente(dados, true);
        atualizarIndicadorRascunho(`Rascunho protegido: ${new Date().toLocaleTimeString('pt-BR')}`, 'rascunho');
        agendarVerificacaoIntegridadeAtual(250, true);
        return true;
    } catch(e) {
        console.error('Falha no auto-salvamento:', e); registrarErroApp('autoSalvarRascunho', e);
        atualizarIndicadorRascunho('Falha ao salvar rascunho', 'erro');
        return false;
    }
}

async function verificarRascunhoPendente() {
    // v88: não interrompe mais a tela inicial com mensagem de recuperação.
    // Os rascunhos continuam persistidos e ficam disponíveis na seção Rascunhos do Histórico.
    if (typeof localforage === 'undefined') return;
    try {
        await migrarRascunhoLegadoV73();
    } catch(e) {
        console.error('Falha ao preparar rascunhos persistentes:', e);
        registrarErroApp('verificarRascunhoPendente', e);
    }
}

function limparAutoPreenchimentoBancoHorasAnterior() {
    if (!bancoHorasAutoFillAnterior) return;
    const mapa = { cliente:'bh_cliente', motivo:'bh_motivo', local:'bh_local', chegada:'bh_chegada', saida:'bh_saida' };
    Object.entries(mapa).forEach(([campo, id]) => {
        const el = document.getElementById(id);
        const valorAnterior = String(bancoHorasAutoFillAnterior?.[campo] || '');
        if (el && valorAnterior && el.value === valorAnterior) el.value = '';
    });
    bancoHorasAutoFillAnterior = null;
}

function esconderSugestaoOSBancoHoras() {
    const box = document.getElementById('bh_os_helper');
    const select = document.getElementById('bh_os_encontradas');
    if (box) box.classList.add('hidden');
    if (select) { select.classList.add('hidden'); select.innerHTML = ''; }
    bancoHorasOSDataOpcoes = [];
}

async function obterOSDoHistoricoNaData(data) {
    if (!dataISOValida(data) || typeof localforage === 'undefined') return [];
    const historico = await obterHistoricoSalvo();
    const encontrados = [];
    for (const meta of (Array.isArray(historico) ? historico : [])) {
        if (!idLocalSeguro(String(meta?.id || ''))) continue;
        let doc = null;
        try { doc = await localforage.getItem(`os_doc_${meta.id}`); } catch (_) { continue; }
        if (!doc || !Array.isArray(doc.ordens)) continue;
        doc.ordens.forEach((ordem, indice) => {
            if (!ordem || ordem.cbServInterno || ordem.cbMontagemSala) return;
            const dias = Array.isArray(ordem.diasExternos) && ordem.diasExternos.length
                ? ordem.diasExternos
                : [{ data: ordem.dt || '', chegada: ordem.hc || '', fim: ordem.hs || '' }];
            const diaCorrespondente = dias.find(d => String(d?.data || '') === data);
            if (!diaCorrespondente) return;
            encontrados.push({
                documentoId: String(doc.id || meta.id || ''),
                indice,
                osNum: String(ordem.osNum || '').trim(),
                cliente: String(ordem.cliente || '').trim(),
                equipamento: String(ordem.equipamento || '').trim(),
                local: String(ordem.cidadeVisita || '').trim(), // compatibilidade com O.S. criadas na v93/v94
                chegada: horaValida(diaCorrespondente.chegada) ? diaCorrespondente.chegada : '',
                saida: horaValida(diaCorrespondente.fim) ? diaCorrespondente.fim : ''
            });
        });
    }
    return encontrados;
}

function aplicarDadosOSNoBancoHoras(opcao) {
    if (!opcao) return;
    limparAutoPreenchimentoBancoHorasAnterior();
    const cliente = String(opcao.cliente || '').trim();
    const campoCliente = document.getElementById('bh_cliente');
    if (campoCliente && cliente) campoCliente.value = cliente;
    // v96: somente o nome do cliente é reaproveitado. Motivo, local e horários permanecem manuais.
    bancoHorasAutoFillAnterior = cliente ? { cliente } : null;
}

function aplicarOSSelecionadaBancoHoras() {
    const select = document.getElementById('bh_os_encontradas');
    const idx = Number(select?.value || 0);
    const opcao = bancoHorasOSDataOpcoes[idx];
    if (!opcao) return;
    aplicarDadosOSNoBancoHoras(opcao);
    const texto = document.getElementById('bh_os_helper_text');
    if (texto) texto.textContent = `Cliente${opcao.osNum ? ` da O.S. #${opcao.osNum}` : ''} preenchido automaticamente. Motivo, local e horários continuam para preenchimento manual.`;
}

async function preencherBancoHorasPorData() {
    if (bancoHorasEdicaoId) return; // editar lançamento nunca deve ser sobrescrito por sugestão automática
    const data = document.getElementById('bh_data')?.value || '';
    limparAutoPreenchimentoBancoHorasAnterior();
    // v98: a consulta fica silenciosa. Nenhum quadro, seletor de O.S. ou equipamento aparece na tela.
    esconderSugestaoOSBancoHoras();
    if (!dataISOValida(data)) return;
    try {
        const encontrados = await obterOSDoHistoricoNaData(data);
        if (!encontrados.length) return;
        bancoHorasOSDataOpcoes = encontrados; // preservado por compatibilidade com funções antigas, sem exibição visual.
        const clientesUnicos = [];
        const chavesClientes = new Set();
        encontrados.forEach(o => {
            const cliente = String(o?.cliente || '').trim();
            const chave = cliente.toLocaleLowerCase('pt-BR');
            if (cliente && !chavesClientes.has(chave)) { chavesClientes.add(chave); clientesUnicos.push(o); }
        });
        // Se todas as O.S. da data pertencem ao mesmo cliente, preenche silenciosamente.
        // Se houver clientes diferentes no mesmo dia, não arrisca escolher o cliente errado: o técnico preenche manualmente.
        if (clientesUnicos.length === 1) aplicarDadosOSNoBancoHoras(clientesUnicos[0]);
    } catch (e) {
        console.warn('Não foi possível consultar O.S. pela data para o Banco de Horas:', e);
        registrarErroApp('preencherBancoHorasPorData', e);
        esconderSugestaoOSBancoHoras();
    }
}

function sanitizarRegistoBancoHoras(reg) {
    const limpo = { ...(reg || {}) };
    // v94: dados de veículo/quilometragem pertencem exclusivamente ao relatório de O.S.
    // O Banco de Horas recebe somente data, cliente, cidade/local e horários (mais vínculo da O.S.).
    delete limpo.placaVeiculo;
    delete limpo.kmSaida;
    delete limpo.kmChegada;
    delete limpo.totalKm;
    return limpo;
}

async function executarComBloqueioBancoHoras(operacao) {
    if (typeof operacao !== 'function') throw new Error('Operação de Banco de Horas inválida.');
    if (typeof navigator === 'undefined' || !navigator.locks || typeof navigator.locks.request !== 'function') {
        throw new Error('Bloqueio entre abas indisponível; gravação do Banco de Horas cancelada por segurança.');
    }
    return navigator.locks.request('multi-os-banco-horas', { mode: 'exclusive' }, operacao);
}

async function persistirBancoHorasSeguro(novosRegistos) {
    try {
        if (!Array.isArray(novosRegistos)) throw new Error('Banco de horas inválido');
        return await executarComBloqueioBancoHoras(async () => {
            const limpos = novosRegistos.map(sanitizarRegistoBancoHoras);
            const anteriorArmazenadoBruto = await localforage.getItem('banco_horas_data');
            const anteriorArmazenado = Array.isArray(anteriorArmazenadoBruto) ? anteriorArmazenadoBruto.map(sanitizarRegistoBancoHoras) : [];
            const baseLocal = Array.isArray(registosBancoHoras) ? registosBancoHoras.map(sanitizarRegistoBancoHoras) : [];
            const assinatura = lista => JSON.stringify(lista);
            if (assinatura(anteriorArmazenado) !== assinatura(baseLocal)) {
                // Outra aba/sessão gravou enquanto esta tela estava aberta. Atualiza a base local e exige nova tentativa.
                registosBancoHoras = anteriorArmazenado;
                mostrarToast('O Banco de Horas mudou em outra aba. Os dados foram atualizados; tente salvar novamente.', true);
                return false;
            }
            if (Array.isArray(anteriorArmazenadoBruto)) await localforage.setItem('banco_horas_recovery_v66', anteriorArmazenadoBruto);
            await localforage.setItem('banco_horas_data', limpos);
            const confirmado = await localforage.getItem('banco_horas_data');
            if (!Array.isArray(confirmado) || assinatura(confirmado.map(sanitizarRegistoBancoHoras)) !== assinatura(limpos)) throw new Error('Falha ao confirmar Banco de Horas gravado.');
            registosBancoHoras = limpos;
            return true;
        });
    } catch(e) { console.error('Falha ao salvar banco de horas:', e); registrarErroApp('bancoHoras', e); mostrarToast('Não foi possível salvar o banco de horas. Os dados anteriores foram mantidos.', true); return false; }
}

async function sincronizarBancoHorasAPartirDaOS(dados) {
    const ordens = Array.isArray(dados?.ordens) ? dados.ordens.filter(o => o && o.integrarBancoHoras && !o.cbServInterno && !o.cbMontagemSala) : [];
    if (!ordens.length) return { ok:true, total:0, atualizados:0, criados:0 };
    let novos = Array.isArray(registosBancoHoras) ? [...registosBancoHoras] : [];
    let atualizados = 0, criados = 0;

    for (const ordem of ordens) {
        const integracaoId = String(ordem.integracaoBhId || '');
        if (!idLocalSeguro(integracaoId)) throw new Error(`Identificador de integração inválido na O.S. ${ordem.osNum || ''}`.trim());
        if (!dataISOValida(ordem.dt) || !horaValida(ordem.hc) || !horaValida(ordem.hs)) throw new Error(`Data/horário inválido para integrar a O.S. ${ordem.osNum || ''} ao Banco de Horas.`.trim());
        const cidade = String(ordem.cidadeVisita || '').trim();
        if (!cidade) throw new Error(`Informe a cidade/local da O.S. ${ordem.osNum || ''} para integrar ao Banco de Horas.`.trim());
        const isCredito = ordem.integracaoBhCredito !== false;
        const reg = {
            id: '',
            data: ordem.dt,
            cliente: String(ordem.cliente || '').trim(),
            motivo: `Visita externa${ordem.osNum ? ` - O.S. #${ordem.osNum}` : ''}`,
            local: cidade,
            chegada: ordem.hc,
            saida: ordem.hs,
            isCredito,
            balancoFinal: calcularMinsDesvio(ordem.hc, ordem.hs, isCredito),
            origemIntegracaoId: integracaoId,
            origemDocumentoId: String(dados.id || ''),
            origemOsNum: String(ordem.osNum || ''),
            origemTipo: 'os'
        };
        const idx = novos.findIndex(r => String(r?.origemIntegracaoId || '') === integracaoId);
        if (idx >= 0) { reg.id = novos[idx].id; novos[idx] = sanitizarRegistoBancoHoras({ ...novos[idx], ...reg }); atualizados++; }
        else { reg.id = novoIdLocal(); novos.push(sanitizarRegistoBancoHoras(reg)); criados++; }
    }
    novos.sort((a,b) => new Date(a.data) - new Date(b.data));
    const ok = await persistirBancoHorasSeguro(novos);
    if (!ok) throw new Error('Falha ao persistir integração com o Banco de Horas.');
    const resultado = { ok:true, total:ordens.length, atualizados, criados, data:new Date().toISOString(), documentoId:String(dados.id || '') };
    try { await localforage.setItem('diagnostico_ultima_integracao_bh_v94', resultado); } catch (_) {}
    return resultado;
}

function formatarMins(minsTotais) {
    const isNegativo = minsTotais < 0; const absMins = Math.abs(minsTotais); const h = Math.floor(absMins / 60); const m = absMins % 60;
    return `${isNegativo ? '-' : (minsTotais > 0 ? '+' : '')}${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}`;
}

function calcularMinsDesvio(horaEntrada, horaSaida, isCredito) {
    const [eH, eM] = horaEntrada.split(':').map(Number); const [sH, sM] = horaSaida.split(':').map(Number);
    let mins = (sH * 60 + sM) - (eH * 60 + eM); if (mins < 0) mins += 1440; return isCredito ? mins : -mins; 
}

function atualizarModoEdicaoBancoHoras() {
    const emEdicao = !!bancoHorasEdicaoId;
    const aviso = document.getElementById('bh_edicao_aviso');
    const btnHorario = document.getElementById('btnBhAdicionarHorario');
    const txtHorario = document.getElementById('btnBhAdicionarHorarioTxt');
    const btnDia = document.getElementById('btnBhAdicionarDiaCompleto');
    const btnCancelar = document.getElementById('btnBhCancelarEdicao');
    if (aviso) aviso.classList.toggle('hidden', !emEdicao);
    if (txtHorario) txtHorario.textContent = emEdicao ? 'Salvar alterações' : 'Adicionar por Horário';
    if (btnHorario) {
        btnHorario.classList.toggle('bg-blue-600', emEdicao);
        btnHorario.classList.toggle('hover:bg-blue-700', emEdicao);
        btnHorario.classList.toggle('bg-gray-800', !emEdicao);
        btnHorario.classList.toggle('hover:bg-gray-900', !emEdicao);
    }
    if (btnDia) btnDia.classList.toggle('hidden', emEdicao);
    if (btnCancelar) btnCancelar.classList.toggle('hidden', !emEdicao);
}

function limparCamposBancoHorasAposGravar() {
    ['bh_cliente','bh_motivo','bh_local','bh_chegada','bh_saida'].forEach(id => {
        const el = document.getElementById(id); if (el) el.value = '';
    });
    bancoHorasAutoFillAnterior = null;
    esconderSugestaoOSBancoHoras();
    const credito = document.getElementById('bh_tipo_credito'); if (credito) credito.checked = true;
    const debito = document.getElementById('bh_tipo_debito'); if (debito) debito.checked = false;
}

function iniciarEdicaoRegistoHora(id) {
    const reg = registosBancoHoras.find(r => String(r.id) === String(id));
    if (!reg) { mostrarToast('Lançamento não encontrado.', true); return; }
    bancoHorasEdicaoId = String(reg.id);
    esconderSugestaoOSBancoHoras(); bancoHorasAutoFillAnterior = null;
    document.getElementById('bh_data').value = reg.data || '';
    document.getElementById('bh_cliente').value = reg.cliente || '';
    document.getElementById('bh_motivo').value = reg.motivo || '';
    document.getElementById('bh_local').value = reg.local || '';
    document.getElementById('bh_chegada').value = reg.chegada || '';
    document.getElementById('bh_saida').value = reg.saida || '';
    const credito = reg.isCredito !== undefined ? !!reg.isCredito : Number(reg.balancoFinal) >= 0;
    document.getElementById('bh_tipo_credito').checked = credito;
    document.getElementById('bh_tipo_debito').checked = !credito;
    atualizarModoEdicaoBancoHoras();
    const campoData = document.getElementById('bh_data');
    if (campoData) { campoData.scrollIntoView({ behavior: 'smooth', block: 'center' }); setTimeout(() => campoData.focus({preventScroll:true}), 350); }
    mostrarToast('Lançamento carregado para edição.');
}

function cancelarEdicaoBancoHoras() {
    bancoHorasEdicaoId = null;
    atualizarModoEdicaoBancoHoras();
    limparCamposBancoHorasAposGravar();
    mostrarToast('Edição cancelada.');
}

async function adicionarRegistoBancoHoras() {
    const data = document.getElementById('bh_data').value;
    const cliente = document.getElementById('bh_cliente').value;
    const motivo = document.getElementById('bh_motivo').value;
    const local = document.getElementById('bh_local').value;
    const chegada = document.getElementById('bh_chegada').value;
    const saida = document.getElementById('bh_saida').value;
    const isCredito = document.getElementById('bh_tipo_credito').checked;
    if(!data || !chegada || !saida) { mostrarToast('Preencha Data e Horários!', true); return; }
    if(!dataISOValida(data) || !horaValida(chegada) || !horaValida(saida)) { mostrarToast('Data ou horário inválido.', true); return; }

    if (bancoHorasEdicaoId) {
        const indice = registosBancoHoras.findIndex(r => String(r.id) === String(bancoHorasEdicaoId));
        if (indice < 0) { bancoHorasEdicaoId = null; atualizarModoEdicaoBancoHoras(); mostrarToast('O lançamento que estava sendo editado não foi encontrado.', true); return; }
        const atualizado = { ...registosBancoHoras[indice], data, cliente, motivo, local, chegada, saida, isCredito, balancoFinal: calcularMinsDesvio(chegada, saida, isCredito) };
        const novosRegistos = registosBancoHoras.map((r, i) => i === indice ? atualizado : r).sort((a,b) => new Date(a.data) - new Date(b.data));
        if(!await persistirBancoHorasSeguro(novosRegistos)) return;
        bancoHorasEdicaoId = null;
        atualizarModoEdicaoBancoHoras();
        limparCamposBancoHorasAposGravar();
        const mesDoRegisto = data.slice(0, 7); document.getElementById('bh_mes_inicio').value = mesDoRegisto; document.getElementById('bh_mes_fim').value = mesDoRegisto;
        renderTabelaBancoHoras(); mostrarToast('Lançamento atualizado com sucesso!');
        return;
    }

    const novoReg = { id: novoIdLocal(), data, cliente, motivo, local, chegada, saida, isCredito, balancoFinal: calcularMinsDesvio(chegada, saida, isCredito) };
    const novosRegistos = [...registosBancoHoras, novoReg].sort((a,b) => new Date(a.data) - new Date(b.data)); if(!await persistirBancoHorasSeguro(novosRegistos)) return;
    limparCamposBancoHorasAposGravar();
    const mesDoRegisto = data.slice(0, 7); document.getElementById('bh_mes_inicio').value = mesDoRegisto; document.getElementById('bh_mes_fim').value = mesDoRegisto;
    renderTabelaBancoHoras(); mostrarToast('Lançamento efetuado!');
}

async function adicionarDiaCompletoBancoHoras() {
    if (bancoHorasEdicaoId) { mostrarToast('Conclua ou cancele a edição atual antes de adicionar um dia completo.', true); return; }
    const data = document.getElementById('bh_data').value;
    const cliente = document.getElementById('bh_cliente').value;
    const motivoInput = document.getElementById('bh_motivo').value.trim();
    const local = document.getElementById('bh_local').value;
    const isCredito = document.getElementById('bh_tipo_credito').checked;
    if(!data) { mostrarToast('Selecione a Data!', true); return; }
    if(!dataISOValida(data)) { mostrarToast('Data inválida.', true); return; }
    const dateObj = new Date(data + 'T00:00:00'); const dayOfWeek = dateObj.getDay();
    let mins = 0; let chegada = '08:00'; let saida = '17:00';
    if (dayOfWeek >= 1 && dayOfWeek <= 4) { mins = 540; chegada = '08:00'; saida = '17:00'; }
    else if (dayOfWeek === 5) { mins = 480; chegada = '08:00'; saida = '16:00'; }
    else { mostrarToast('Aviso: Fim de semana (Sáb/Dom) considerado 0h.', true); return; }
    const balancoFinal = isCredito ? mins : -mins;
    const motivoFinal = motivoInput ? `${motivoInput} (Dia Completo)` : 'Dia Completo';
    const novoReg = { id: novoIdLocal(), data, cliente, motivo: motivoFinal, local, chegada, saida, isCredito, balancoFinal };
    const novosRegistos = [...registosBancoHoras, novoReg].sort((a,b) => new Date(a.data) - new Date(b.data));
    if(!await persistirBancoHorasSeguro(novosRegistos)) return;
    limparCamposBancoHorasAposGravar();
    const mesDoRegisto = data.slice(0, 7); document.getElementById('bh_mes_inicio').value = mesDoRegisto; document.getElementById('bh_mes_fim').value = mesDoRegisto;
    renderTabelaBancoHoras(); mostrarToast(`Dia completo adicionado (${mins/60}h)!`);
}

async function removerRegistoHora(id) {
    if(!confirm('Apagar este registo?')) return;
    const novosRegistos = registosBancoHoras.filter(r => String(r.id) !== String(id));
    if(await persistirBancoHorasSeguro(novosRegistos)) {
        if (String(bancoHorasEdicaoId || '') === String(id)) { bancoHorasEdicaoId = null; atualizarModoEdicaoBancoHoras(); limparCamposBancoHorasAposGravar(); }
        renderTabelaBancoHoras();
    }
}

async function limparTabelaHoras() {
    const inicioVal = document.getElementById('bh_mes_inicio').value; const fimVal = document.getElementById('bh_mes_fim').value; if(!inicioVal || !fimVal) return;
    if(confirm('Apagar TODOS os registos do período?')) {
        const removidos = new Set(registosBancoHoras.filter(r => { const mes = r.data.slice(0, 7); return mes >= inicioVal && mes <= fimVal; }).map(r => String(r.id)));
        const novosRegistos = registosBancoHoras.filter(r => { const mes = r.data.slice(0, 7); return !(mes >= inicioVal && mes <= fimVal); });
        if(await persistirBancoHorasSeguro(novosRegistos)) {
            if (bancoHorasEdicaoId && removidos.has(String(bancoHorasEdicaoId))) { bancoHorasEdicaoId = null; atualizarModoEdicaoBancoHoras(); limparCamposBancoHorasAposGravar(); }
            renderTabelaBancoHoras(); mostrarToast('Dados apagados.');
        }
    }
}

function renderTabelaBancoHoras() {
    const tbody = document.getElementById('bh_tabela_registos');
    const inicioVal = document.getElementById('bh_mes_inicio').value; const fimVal = document.getElementById('bh_mes_fim').value;
    let regsFiltrados = registosBancoHoras;
    if (inicioVal && fimVal) regsFiltrados = registosBancoHoras.filter(r => { const m = r.data.slice(0, 7); return m >= inicioVal && m <= fimVal; });
    let html = ''; let totalPeriodo = 0;
    if(regsFiltrados.length === 0) {
        html = `<tr><td colspan="5" class="p-6 text-center text-gray-400 font-medium">Nenhum registo encontrado.</td></tr>`;
    } else {
        regsFiltrados.forEach(reg => {
            totalPeriodo += reg.balancoFinal;
            const textoBalanco = formatarMins(reg.balancoFinal); const corBal = reg.balancoFinal > 0 ? 'text-blue-600' : (reg.balancoFinal < 0 ? 'text-red-600' : 'text-gray-500');
            const emEdicao = String(bancoHorasEdicaoId || '') === String(reg.id);
            html += `
            <tr class="${emEdicao ? 'bg-blue-50/80' : 'hover:bg-blue-50/50'} transition-colors">
                <td class="p-4 font-semibold text-gray-700 whitespace-nowrap">${reg.data.split('-').reverse().join('/')}</td>
                <td class="p-4"><div class="font-bold text-gray-900">${escapeHTML(reg.cliente || '-')}</div><div class="text-xs text-gray-500 mt-0.5">${escapeHTML(reg.local || '-')} | ${escapeHTML(reg.motivo || '-')}</div>${reg.origemTipo === 'os' ? `<div class="text-[10px] font-bold text-blue-600 mt-1">Vinculado à O.S.${reg.origemOsNum ? ` #${escapeHTML(reg.origemOsNum)}` : ''}</div>` : ''}</td>
                <td class="p-4 font-mono text-gray-600 text-center whitespace-nowrap">${reg.chegada} - ${reg.saida}</td>
                <td class="p-4 text-right font-mono font-black ${corBal} text-base whitespace-nowrap">${textoBalanco}</td>
                <td class="p-4 text-center whitespace-nowrap"><div class="inline-flex items-center gap-1">
                    <button type="button" onclick="iniciarEdicaoRegistoHora('${reg.id}')" class="text-blue-500 hover:text-blue-700 p-2 rounded-lg hover:bg-blue-50 transition-colors" title="Editar lançamento" aria-label="Editar lançamento"><svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 13H9v-2.828l6.586-6.586z"></path></svg></button>
                    <button type="button" onclick="removerRegistoHora('${reg.id}')" class="text-gray-400 hover:text-red-600 p-2 rounded-lg hover:bg-red-50 transition-colors" title="Excluir lançamento" aria-label="Excluir lançamento"><svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"></path></svg></button>
                </div></td>
            </tr>`;
        });
    }
    tbody.innerHTML = html;
    let totalGlobal = 0; registosBancoHoras.forEach(r => totalGlobal += r.balancoFinal);
    const valPeriodoEl = document.getElementById('bh_periodo_horas'); const badgePeriodo = document.getElementById('bh_status_periodo');
    valPeriodoEl.textContent = formatarMins(totalPeriodo);
    if(totalPeriodo > 0) { valPeriodoEl.className = 'text-4xl font-black font-mono text-blue-400 tracking-tight'; badgePeriodo.textContent = 'CRÉDITO'; badgePeriodo.className = 'px-2.5 py-1 rounded-md text-[10px] font-bold bg-blue-900/50 text-blue-400 uppercase tracking-widest border border-blue-800'; }
    else if (totalPeriodo < 0) { valPeriodoEl.className = 'text-4xl font-black font-mono text-red-400 tracking-tight'; badgePeriodo.textContent = 'DÉBITO'; badgePeriodo.className = 'px-2.5 py-1 rounded-md text-[10px] font-bold bg-red-900/50 text-red-400 uppercase tracking-widest border border-red-800'; }
    else { valPeriodoEl.className = 'text-4xl font-black font-mono text-gray-300 tracking-tight'; badgePeriodo.textContent = 'NEUTRO'; badgePeriodo.className = 'px-2.5 py-1 rounded-md text-[10px] font-bold bg-gray-700 text-gray-300 uppercase tracking-widest border border-gray-600'; }
    const valTotalEl = document.getElementById('bh_total_horas'); const badgeStatus = document.getElementById('bh_status_saldo'); const cardGlow = document.getElementById('card_global_glow');
    valTotalEl.textContent = formatarMins(totalGlobal);
    cardGlow.classList.remove('shadow-[0_0_20px_rgba(37,99,235,0.3)]', 'shadow-[0_0_20px_rgba(239,68,68,0.3)]', 'border-blue-800', 'border-red-800');
    if(totalGlobal > 0) { valTotalEl.className = 'text-4xl font-black font-mono text-blue-400 tracking-tight'; badgeStatus.textContent = 'A RECEBER'; badgeStatus.className = 'px-2.5 py-1 rounded-md text-[10px] font-bold bg-blue-900/50 text-blue-400 uppercase tracking-widest border border-blue-800'; cardGlow.classList.add('shadow-[0_0_20px_rgba(37,99,235,0.3)]', 'border-blue-800'); }
    else if (totalGlobal < 0) { valTotalEl.className = 'text-4xl font-black font-mono text-red-400 tracking-tight'; badgeStatus.textContent = 'A COMPENSAR'; badgeStatus.className = 'px-2.5 py-1 rounded-md text-[10px] font-bold bg-red-900/50 text-red-400 uppercase tracking-widest border border-red-800'; cardGlow.classList.add('shadow-[0_0_20px_rgba(239,68,68,0.3)]', 'border-red-800'); }
    else { valTotalEl.className = 'text-4xl font-black font-mono text-gray-300 tracking-tight'; badgeStatus.textContent = 'REGULARIZADO'; badgeStatus.className = 'px-2.5 py-1 rounded-md text-[10px] font-bold bg-gray-700 text-gray-300 uppercase tracking-widest border border-gray-600'; }
}

async function compartilharArquivoBancoHoras(blob, nomeFicheiro, mimeType, titulo) {
    try {
        const ficheiro = new File([blob], nomeFicheiro, { type: mimeType });
        if (navigator.canShare && navigator.canShare({ files: [ficheiro] })) {
            try {
                await navigator.share({ title: titulo || 'Banco de Horas', files: [ficheiro] });
                mostrarToast('Arquivo pronto para partilha!');
                return true;
            } catch (err) {
                if (err?.name === 'AbortError') return false;
                console.warn('Partilha indisponível; será feito download:', err);
            }
        }
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a'); a.href = url; a.download = nomeFicheiro; document.body.appendChild(a); a.click(); document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 1500);
        mostrarToast('Arquivo gerado!');
        return true;
    } catch (e) {
        console.error('Falha ao partilhar/baixar Banco de Horas:', e);
        mostrarToast('Não foi possível gerar o arquivo.', true);
        return false;
    }
}

function obterRegistosBancoHorasDoFiltro() {
    const inicioVal = document.getElementById('bh_mes_inicio')?.value || '';
    const fimVal = document.getElementById('bh_mes_fim')?.value || '';
    let regsFiltrados = registosBancoHoras;
    let strPeriodo = 'Todos os Registos';
    if (inicioVal && fimVal) {
        regsFiltrados = registosBancoHoras.filter(r => { const mesRegisto = String(r.data || '').slice(0, 7); return mesRegisto >= inicioVal && mesRegisto <= fimVal; });
        strPeriodo = `${inicioVal.split('-').reverse().join('/')} a ${fimVal.split('-').reverse().join('/')}`;
    }
    return { inicioVal, fimVal, regsFiltrados, strPeriodo };
}

async function gerarPdfBancoHoras() {
    if (!window.jspdf?.jsPDF) { mostrarToast('Motor de PDF indisponível. Verifique a ligação ou o cache offline.', true); return; }
    try {
        const { inicioVal, fimVal, regsFiltrados, strPeriodo } = obterRegistosBancoHorasDoFiltro();
        if(regsFiltrados.length === 0) { mostrarToast('Não há dados.', true); return; }
        const { jsPDF } = window.jspdf; const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
        const pageW = doc.internal.pageSize.getWidth(); const pageH = doc.internal.pageSize.getHeight(); let startYHeader = 25;
        if (imgObject && logoImgData) { const ratio = Math.min(45 / imgObject.width, 15 / imgObject.height); doc.addImage(logoImgData, logoImgFormat || 'PNG', 15, 9, imgObject.width * ratio, imgObject.height * ratio); startYHeader = Math.max(25, 9 + (imgObject.height * ratio) + 5); }
        doc.setFont('helvetica', 'bold'); doc.setFontSize(16); doc.setTextColor(31, 41, 55); doc.text('RELATÓRIO DE HORAS', pageW / 2, 15, { align: 'center' });
        doc.setFontSize(9); doc.setFont('helvetica', 'normal'); doc.setTextColor(75, 85, 99); doc.text(`Técnico: ${document.getElementById('bh_nome_tecnico').value || 'Não Preenchido'}`, 15, startYHeader); doc.text(`Período: ${strPeriodo}`, pageW - 15, startYHeader, { align: 'right' });
        doc.setDrawColor(226, 232, 240); doc.line(15, startYHeader + 3.5, pageW - 15, startYHeader + 3.5);
        const corpoTabela = []; let totalPeriodo = 0;
        regsFiltrados.forEach(reg => { totalPeriodo += Number(reg.balancoFinal) || 0; corpoTabela.push([reg.data.split('-').reverse().join('/'), reg.cliente || '-', reg.motivo || '-', reg.local || '-', `${reg.chegada} - ${reg.saida}`, formatarMins(reg.balancoFinal)]); });
        let totalGlobal = 0; registosBancoHoras.forEach(r => totalGlobal += Number(r.balancoFinal) || 0);
        doc.autoTable({ startY: startYHeader + 7, head: [['Data', 'Cliente', 'Motivo / Atividade', 'Local', 'Período', 'Extra / Falta']], body: corpoTabela, theme: 'grid', margin: { left: 15, right: 15, bottom: 16 }, headStyles: { fillColor: [16, 185, 129], textColor: [255,255,255], fontStyle: 'bold', halign: 'left' }, styles: { fontSize: 8.3, cellPadding: 2.6, textColor: [55,65,81], lineColor: [226,232,240], lineWidth: 0.2, valign: 'middle' }, alternateRowStyles: { fillColor: [248,250,252] }, columnStyles: { 0: { cellWidth: 29 }, 4: { cellWidth: 38, halign: 'center' }, 5: { cellWidth: 28, halign: 'right', fontStyle: 'bold' } } });
        let resumoY = doc.lastAutoTable.finalY + 10; const cardH = 31; const assinaturaEspaco = 32;
        if (resumoY + cardH + assinaturaEspaco > pageH - 10) { doc.addPage(); resumoY = 23; }
        doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(107,114,128); doc.text(`${regsFiltrados.length} lançamento${regsFiltrados.length === 1 ? '' : 's'} no período selecionado`, 15, resumoY - 3);
        const gap = 8; const cardW = (pageW - 30 - gap) / 2;
        const desenharCardSaldo = (x, titulo, valor, minutos, subtitulo) => { const cor = minutos > 0 ? [37,99,235] : (minutos < 0 ? [239,68,68] : [75,85,99]); doc.setFillColor(248,250,252); doc.setDrawColor(226,232,240); doc.roundedRect(x, resumoY, cardW, cardH, 3, 3, 'FD'); doc.setFillColor(...cor); doc.roundedRect(x, resumoY, 3.2, cardH, 1.5, 1.5, 'F'); doc.setFont('helvetica','bold'); doc.setFontSize(9); doc.setTextColor(75,85,99); doc.text(titulo, x + 9, resumoY + 8); doc.setFont('helvetica','bold'); doc.setFontSize(19); doc.setTextColor(...cor); doc.text(valor, x + 9, resumoY + 21); doc.setFont('helvetica','normal'); doc.setFontSize(7.5); doc.setTextColor(107,114,128); doc.text(subtitulo, x + cardW - 8, resumoY + 21, { align: 'right' }); };
        desenharCardSaldo(15, 'SALDO DO PERÍODO', formatarMins(totalPeriodo), totalPeriodo, totalPeriodo > 0 ? 'CRÉDITO' : (totalPeriodo < 0 ? 'DÉBITO' : 'NEUTRO'));
        desenharCardSaldo(15 + cardW + gap, 'SALDO ACUMULADO', formatarMins(totalGlobal), totalGlobal, totalGlobal > 0 ? 'A RECEBER' : (totalGlobal < 0 ? 'A COMPENSAR' : 'REGULARIZADO'));
        const assinaturaY = resumoY + cardH + 21; doc.setDrawColor(75,85,99); doc.setLineWidth(0.25); doc.line((pageW/2)-55, assinaturaY, (pageW/2)+55, assinaturaY); doc.setFont('helvetica','normal'); doc.setFontSize(8); doc.setTextColor(75,85,99); doc.text('ASSINATURA', pageW/2, assinaturaY + 5, { align: 'center' });
        const paginas = doc.getNumberOfPages(); for (let p = 1; p <= paginas; p++) { doc.setPage(p); doc.setFont('helvetica','normal'); doc.setFontSize(7.5); doc.setTextColor(148,163,184); doc.text('Multi-OS Pro • Banco de Horas', 15, pageH - 6); doc.text(`Página ${p} de ${paginas}`, pageW - 15, pageH - 6, { align: 'right' }); }
        const nomeTec = (document.getElementById('bh_nome_tecnico').value || 'Tecnico').replace(/[^a-z0-9]+/gi, '_').replace(/^_+|_+$/g, '').slice(0,40) || 'Tecnico';
        const periodoArquivo = inicioVal && fimVal ? `${inicioVal.replace(/-/g, '')}_${fimVal.replace(/-/g, '')}` : dataLocalISO().replace(/-/g,'');
        const nomeArquivo = `Horas_${nomeTec}_${periodoArquivo}.pdf`;
        const blobPdf = doc.output('blob');
        await compartilharArquivoBancoHoras(blobPdf, nomeArquivo, 'application/pdf', 'Banco de Horas - PDF');
    } catch (err) { console.error('Erro ao gerar folha de ponto:', err); mostrarToast('Não foi possível gerar a folha de ponto em PDF.', true); }
}

async function gerarExcelBancoHoras() {
    try {
        const { inicioVal, fimVal, regsFiltrados, strPeriodo } = obterRegistosBancoHorasDoFiltro();
        if (!regsFiltrados.length) { mostrarToast('Não há dados para exportar.', true); return; }
        const tecnico = document.getElementById('bh_nome_tecnico')?.value || 'Não Preenchido';
        const totalPeriodo = regsFiltrados.reduce((soma, r) => soma + (Number(r.balancoFinal) || 0), 0);
        const totalGlobal = registosBancoHoras.reduce((soma, r) => soma + (Number(r.balancoFinal) || 0), 0);
        const xml = (v) => String(v ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&apos;');
        const cell = (v, style='Cell') => `<Cell ss:StyleID="${style}"><Data ss:Type="String">${xml(v)}</Data></Cell>`;
        const rows = regsFiltrados.map(reg => `<Row>${[
            String(reg.data || '').split('-').reverse().join('/'), reg.cliente || '', reg.motivo || '', reg.local || '',
            reg.chegada || '', reg.saida || '', reg.isCredito ? 'Crédito' : 'Débito', formatarMins(Number(reg.balancoFinal) || 0)
        ].map(v => cell(v)).join('')}</Row>`).join('');
        const workbook = `<?xml version="1.0"?><?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
<Styles>
 <Style ss:ID="Default" ss:Name="Normal"><Alignment ss:Vertical="Center"/><Font ss:FontName="Arial" ss:Size="10"/></Style>
 <Style ss:ID="Title"><Font ss:FontName="Arial" ss:Size="15" ss:Bold="1"/><Alignment ss:Horizontal="Center"/></Style>
 <Style ss:ID="Meta"><Font ss:FontName="Arial" ss:Size="10" ss:Bold="1"/></Style>
 <Style ss:ID="Header"><Font ss:FontName="Arial" ss:Size="10" ss:Bold="1" ss:Color="#FFFFFF"/><Interior ss:Color="#10B981" ss:Pattern="Solid"/><Alignment ss:Horizontal="Center"/><Borders><Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1"/><Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1"/><Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1"/><Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1"/></Borders></Style>
 <Style ss:ID="Cell"><Borders><Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/><Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/><Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/><Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/></Borders></Style>
 <Style ss:ID="Saldo"><Font ss:FontName="Arial" ss:Size="11" ss:Bold="1"/></Style>
</Styles>
<Worksheet ss:Name="Banco de Horas"><Table>
<Column ss:Width="75"/><Column ss:Width="150"/><Column ss:Width="150"/><Column ss:Width="130"/><Column ss:Width="70"/><Column ss:Width="70"/><Column ss:Width="75"/><Column ss:Width="85"/>
<Row><Cell ss:MergeAcross="7" ss:StyleID="Title"><Data ss:Type="String">RELATÓRIO DE HORAS</Data></Cell></Row>
<Row><Cell ss:MergeAcross="7" ss:StyleID="Meta"><Data ss:Type="String">Técnico: ${xml(tecnico)}</Data></Cell></Row>
<Row><Cell ss:MergeAcross="7" ss:StyleID="Meta"><Data ss:Type="String">Período: ${xml(strPeriodo)}</Data></Cell></Row>
<Row></Row>
<Row>${['Data','Cliente','Motivo / Atividade','Local','Chegada','Saída','Natureza','Extra / Falta'].map(v=>cell(v,'Header')).join('')}</Row>
${rows}
<Row></Row>
<Row><Cell ss:MergeAcross="7" ss:StyleID="Saldo"><Data ss:Type="String">Saldo do período: ${xml(formatarMins(totalPeriodo))}</Data></Cell></Row>
<Row><Cell ss:MergeAcross="7" ss:StyleID="Saldo"><Data ss:Type="String">Saldo acumulado: ${xml(formatarMins(totalGlobal))}</Data></Cell></Row>
</Table><WorksheetOptions xmlns="urn:schemas-microsoft-com:office:excel"><FreezePanes/><FrozenNoSplit/><SplitHorizontal>5</SplitHorizontal><TopRowBottomPane>5</TopRowBottomPane></WorksheetOptions></Worksheet>
</Workbook>`;
        const blob = new Blob(['\ufeff', workbook], { type: 'application/vnd.ms-excel;charset=utf-8' });
        const nomeTec = tecnico.replace(/[^a-z0-9]+/gi, '_').replace(/^_+|_+$/g, '').slice(0,40) || 'Tecnico';
        const periodoArquivo = inicioVal && fimVal ? `${inicioVal.replace(/-/g, '')}_${fimVal.replace(/-/g, '')}` : dataLocalISO().replace(/-/g,'');
        await compartilharArquivoBancoHoras(blob, `Horas_${nomeTec}_${periodoArquivo}.xls`, 'application/vnd.ms-excel', 'Banco de Horas - Excel');
    } catch (err) {
        console.error('Erro ao gerar Banco de Horas em Excel:', err);
        registrarErroApp('gerarExcelBancoHoras', err);
        mostrarToast('Não foi possível gerar o arquivo Excel.', true);
    }
}

async function prepararCapturaCamera(id, sessaoEsperada = cameraSessaoId) {
    osIdAtualFoto = id;
    cancelarAutoSavePendente();
    try {
        if (typeof localforage !== 'undefined') {
            // Salva o estado atual mesmo que Cliente/OS ainda estejam incompletos.
            await salvarRascunhoPersistente(recolherDadosDoFormulario(), true);
            // Se a câmera já foi fechada/trocada enquanto o rascunho era salvo, não deixa marcador antigo.
            if (sessaoEsperada !== cameraSessaoId) return;
            await localforage.setItem(CAMERA_PENDING_KEY, {
                osId: String(id),
                documentoId: String(documentoAtualId || ''),
                iniciadoEm: Date.now()
            });
        }
    } catch (e) {
        console.error('Falha ao preparar captura:', e);
        registrarErroApp('prepararCapturaCamera', e);
    }
}

function deveLiberarPreviewsParaCamera() {
    // v73: thumbnails pequenos podem permanecer na RAM mesmo com muitas fotos.
    // Só libera previews quando ainda há imagem pesada (Base64 legado ou Blob principal sem thumbnail pronto).
    return Array.from(document.querySelectorAll('.foto-item')).some(item => {
        const base64 = item.querySelector('.foto-b64')?.value || '';
        const mediaId = item.querySelector('.foto-media-id')?.value || '';
        const img = item.querySelector('img');
        if (base64) return true;
        return Boolean(mediaId && img && img.dataset.previewThumbnail !== '1');
    });
}

function liberarPreviewsBlobTemporarios() {
    if (cameraPreviewsLiberados) return;
    let liberouAlgum = false;
    document.querySelectorAll('.foto-item').forEach(item => {
        const img = item.querySelector('img');
        if (!img) return;
        if (img.dataset.objectUrl) {
            try { URL.revokeObjectURL(img.dataset.objectUrl); } catch (_) {}
            delete img.dataset.objectUrl;
        }
        if (img.getAttribute('src')) {
            img.dataset.previewPausado = '1';
            img.style.visibility = 'hidden';
            img.removeAttribute('src');
            liberouAlgum = true;
        }
    });
    cameraPreviewsLiberados = liberouAlgum;
}

async function recarregarPreviewsBlobVisiveis(aguardarRender = false) {
    if (!cameraPreviewsLiberados) return;
    const tarefas = [];
    document.querySelectorAll('.foto-item').forEach(item => {
        const mediaId = item.querySelector('.foto-media-id')?.value || '';
        const base64 = item.querySelector('.foto-b64')?.value || '';
        const img = item.querySelector('img');
        if (!img) return;
        if (img.getAttribute('src')) {
            delete img.dataset.previewPausado;
            img.style.visibility = '';
            return;
        }

        const finalizar = async () => {
            if (aguardarRender && typeof img.decode === 'function' && img.getAttribute('src')) {
                try { await img.decode(); } catch (_) {}
            }
            delete img.dataset.previewPausado;
            img.style.visibility = '';
        };

        if (mediaId) {
            tarefas.push(
                carregarPreviewFotoBlob(img, mediaId)
                    .then(finalizar)
                    .catch(() => { img.alt = 'Foto indisponível'; img.style.visibility = ''; })
            );
        } else if (base64 && dataUrlImagemSegura(base64)) {
            img.src = base64;
            tarefas.push(finalizar());
        } else {
            img.style.visibility = '';
        }
    });

    if (tarefas.length) await Promise.allSettled(tarefas);
    if (aguardarRender) await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    cameraPreviewsLiberados = false;
}

function iniciarMonitorOrientacaoCamera() {
    if (cameraOrientacaoHandler || typeof window === 'undefined') return;
    cameraOrientacaoHandler = event => {
        const beta = Number(event?.beta);
        const gamma = Number(event?.gamma);
        if (!Number.isFinite(beta) || !Number.isFinite(gamma)) return;
        cameraUltimaOrientacaoFisica = { beta, gamma, ts: Date.now() };
    };
    try { window.addEventListener('deviceorientation', cameraOrientacaoHandler, { passive: true }); } catch (_) {}
}

function pararMonitorOrientacaoCamera() {
    if (cameraOrientacaoHandler) {
        try { window.removeEventListener('deviceorientation', cameraOrientacaoHandler); } catch (_) {}
        cameraOrientacaoHandler = null;
    }
    cameraUltimaOrientacaoFisica = { beta: null, gamma: null, ts: 0 };
}

function anguloOrientacaoTela() {
    let angulo = Number(screen?.orientation?.angle);
    if (!Number.isFinite(angulo)) angulo = Number(window.orientation);
    if (!Number.isFinite(angulo)) return 0;
    angulo = ((angulo % 360) + 360) % 360;
    return angulo;
}

function obterRotacaoCorrecaoCamera(video) {
    const vw = Number(video?.videoWidth) || 0;
    const vh = Number(video?.videoHeight) || 0;
    if (!vw || !vh) return 0;

    const quadroPaisagem = vw > vh;
    const telaPaisagem = window.innerWidth > window.innerHeight;
    const anguloTela = anguloOrientacaoTela();

    // Caso mais confiável: a tela girou para paisagem, mas o sensor continua
    // entregando o quadro em retrato. Normalizamos os pixels antes de guardar.
    if (telaPaisagem && !quadroPaisagem) {
        if (anguloTela === 270) return -90;
        if (anguloTela === 90) return 90;
    }

    // Alguns Androids mantêm a interface do PWA em retrato mesmo com o aparelho
    // fisicamente deitado. Nesse caso usamos o sensor apenas quando a leitura é
    // recente e claramente indica paisagem, evitando rotações por pequenos movimentos.
    const o = cameraUltimaOrientacaoFisica;
    const leituraRecente = o.ts && (Date.now() - o.ts) < 2500;
    if (!quadroPaisagem && leituraRecente && Number.isFinite(o.gamma) && Number.isFinite(o.beta)) {
        const absGamma = Math.abs(o.gamma);
        const absBeta = Math.abs(o.beta);
        if (absGamma >= 55 && absBeta <= 65) return o.gamma >= 0 ? 90 : -90;
    }

    return 0;
}

function criarCanvasFrameCamera(video) {
    const alvo = calcularDimensoesCamera(video.videoWidth, video.videoHeight);
    const rotacao = obterRotacaoCorrecaoCamera(video);
    const gira90 = Math.abs(rotacao) === 90;
    const canvas = document.createElement('canvas');
    canvas.width = gira90 ? alvo.height : alvo.width;
    canvas.height = gira90 ? alvo.width : alvo.height;
    const ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });
    if (!ctx) throw new Error('Canvas da câmera indisponível.');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.save();
    ctx.translate(canvas.width / 2, canvas.height / 2);
    if (rotacao) ctx.rotate(rotacao * Math.PI / 180);
    ctx.drawImage(video, -alvo.width / 2, -alvo.height / 2, alvo.width, alvo.height);
    ctx.restore();
    return { canvas, rotacao };
}

function pararStreamCameraInterna() {
    pararMonitorOrientacaoCamera();
    const video = document.getElementById('videoCamera');
    if (video) {
        try { video.pause(); } catch (_) {}
        try { video.srcObject = null; } catch (_) {}
    }
    if (mediaStreamCamera) {
        try { mediaStreamCamera.getTracks().forEach(t => t.stop()); } catch (_) {}
        mediaStreamCamera = null;
    }
}

function definirEstadoCameraInterna(texto = '', carregando = false) {
    const status = document.getElementById('cameraStatusInterna');
    const btn = document.getElementById('btnCapturarCameraInterna');
    if (status) {
        status.textContent = texto || '';
        status.classList.toggle('hidden', !texto);
    }
    if (btn) btn.disabled = Boolean(carregando);
}

function atualizarContadorCameraSessao() {
    const el = document.getElementById('cameraContadorSessao');
    if (!el) return;
    if (cameraFotosCapturadasSessao <= 0) {
        el.textContent = 'Pronto para fotografar';
        return;
    }
    el.textContent = `${cameraFotosCapturadasSessao} foto${cameraFotosCapturadasSessao === 1 ? '' : 's'} capturada${cameraFotosCapturadasSessao === 1 ? '' : 's'}`;
}

function agendarProtecaoCamera(sessao, id) {
    if (cameraProtecaoAgendada) return;
    cameraProtecaoAgendada = true;
    const executar = () => {
        if (sessao !== cameraSessaoId || !mediaStreamCamera) { cameraProtecaoAgendada = false; return; }
        prepararCapturaCamera(id, sessao)
            .catch(() => {})
            .finally(() => { cameraProtecaoAgendada = false; });
    };
    // A câmera tem prioridade absoluta. O rascunho começa somente depois que o vídeo já está visível.
    if (typeof requestIdleCallback === 'function') requestIdleCallback(executar, { timeout: 350 });
    else setTimeout(executar, 0);
}

function agendarPersistenciaFotoCamera() {
    cameraPersistenciaPendente = cameraPersistenciaPendente
        .catch(() => {})
        .then(() => autoSalvarRascunho(true))
        .catch(err => { console.warn('Falha ao persistir foto da sessão da câmera:', err); registrarErroApp('persistenciaCamera', err); });
    return cameraPersistenciaPendente;
}

async function concluirCameraInterna() {
    // Fecha visualmente primeiro. Os Blobs já foram gravados individualmente a cada disparo.
    await fecharCameraInterna(false, true);
    Promise.allSettled([limparMarcadorCapturaCamera(), cameraPersistenciaPendente, autoSalvarRascunho(true)]).catch(() => {});
}

function ocultarModalCameraInterna() {
    const modal = document.getElementById('modalCameraInterna');
    if (modal) modal.classList.add('hidden');
    document.body.style.overflow = '';
    definirEstadoCameraInterna('', false);
}

function preaquecerCameraInterna(id) {
    if (!navigator.mediaDevices?.getUserMedia || mediaStreamCamera || cameraPromessaPreAquecida) return;
    const destino = Number(id || 1);
    cameraPreAquecimentoOsId = destino;
    const promessa = obterStreamCameraComFallback();
    cameraPromessaPreAquecida = promessa;

    // pointerdown acontece um pouco antes do click. Se o clique não vier, liberamos
    // qualquer stream pré-aquecido rapidamente para não manter a câmera ligada sem necessidade.
    if (cameraPreAquecimentoTimer) clearTimeout(cameraPreAquecimentoTimer);
    cameraPreAquecimentoTimer = setTimeout(async () => {
        if (cameraPromessaPreAquecida !== promessa) return;
        cameraPromessaPreAquecida = null;
        cameraPreAquecimentoOsId = null;
        cameraPreAquecimentoTimer = null;
        try {
            const stream = await promessa;
            if (stream) stream.getTracks().forEach(t => t.stop());
        } catch (_) {}
    }, 1800);

    promessa.catch(() => {
        if (cameraPromessaPreAquecida === promessa) {
            cameraPromessaPreAquecida = null;
            cameraPreAquecimentoOsId = null;
            if (cameraPreAquecimentoTimer) clearTimeout(cameraPreAquecimentoTimer);
            cameraPreAquecimentoTimer = null;
        }
    });
}

async function obterStreamCameraRapido(id) {
    const destino = Number(id || 1);
    if (cameraPromessaPreAquecida && cameraPreAquecimentoOsId === destino) {
        const promessa = cameraPromessaPreAquecida;
        cameraPromessaPreAquecida = null;
        cameraPreAquecimentoOsId = null;
        if (cameraPreAquecimentoTimer) clearTimeout(cameraPreAquecimentoTimer);
        cameraPreAquecimentoTimer = null;
        try {
            const stream = await promessa;
            if (stream) return stream;
        } catch (_) {
            // Se o pré-aquecimento falhou, fazemos a tentativa normal abaixo.
        }
    }
    return obterStreamCameraComFallback();
}

async function obterStreamCameraComFallback() {
    // v76: começa com a restrição mais simples possível. A resolução final da foto
    // já é limitada no canvas, então não precisamos negociar tamanho para abrir o sensor.
    const tentativas = [
        { audio: false, video: { facingMode: 'environment' } },
        { audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } } },
        { audio: false, video: true }
    ];

    let ultimoErro = null;
    for (let i = 0; i < tentativas.length; i++) {
        try {
            return await navigator.mediaDevices.getUserMedia(tentativas[i]);
        } catch (err) {
            ultimoErro = err;
            const nome = String(err?.name || '');
            if (nome === 'NotAllowedError' || nome === 'PermissionDeniedError' || nome === 'SecurityError') break;
        }
    }
    throw ultimoErro || new Error('Não foi possível iniciar a câmera.');
}

async function limparMarcadorCapturaCamera() {
    try { if (typeof localforage !== 'undefined') await localforage.removeItem(CAMERA_PENDING_KEY); } catch (_) {}
}

async function tratarCancelamentoFotoNativa(event, source) {
    if (source === 'camera') await limparMarcadorCapturaCamera();
    recarregarPreviewsBlobVisiveis();
    if (event?.target) event.target.value = '';
}

async function tratarRetornoFotoNativa(event, source) {
    const input = event?.target;
    try {
        let pending = null;
        try { if (typeof localforage !== 'undefined') pending = await localforage.getItem(CAMERA_PENDING_KEY); } catch (_) {}
        const destinoId = Number(osIdAtualFoto || pending?.osId || 1);
        const file = input?.files?.[0];
        if (!file) {
            if (source === 'camera') await limparMarcadorCapturaCamera();
            recarregarPreviewsBlobVisiveis();
            return;
        }
        await processarFicheiroImagem(destinoId, file, source);
        if (source === 'camera') await limparMarcadorCapturaCamera();
        recarregarPreviewsBlobVisiveis();
    } finally {
        if (input) input.value = '';
    }
}

async function adicionarFoto(id, source) {
    osIdAtualFoto = id;
    const fotosAtuais = document.querySelectorAll(`#fotosContainer_${id} .foto-item`).length;
    if (fotosAtuais >= 20) { mostrarToast('Limite de 20 fotos por O.S. atingido.', true); return; }

    if (source === 'camera') {
        await abrirCameraInterna(id);
        return;
    }

    const input = document.getElementById('inputGaleriaFotos');
    if (!input) { mostrarToast('Galeria indisponível.', true); return; }
    input.value = '';
    input.click();
}

async function aguardarVideoPronto(video, timeoutMs = 5000) {
    if (!video) throw new Error('Visualização da câmera indisponível.');
    if (video.readyState >= 2 && video.videoWidth > 0) return;
    await new Promise((resolve, reject) => {
        let finalizado = false;
        const concluir = () => { if (finalizado) return; finalizado = true; limpar(); resolve(); };
        const falhar = () => { if (finalizado) return; finalizado = true; limpar(); reject(new Error('A câmera não ficou pronta a tempo.')); };
        const limpar = () => {
            clearTimeout(timer);
            video.removeEventListener('loadedmetadata', concluir);
            video.removeEventListener('canplay', concluir);
        };
        const timer = setTimeout(falhar, timeoutMs);
        video.addEventListener('loadedmetadata', concluir, { once: true });
        video.addEventListener('canplay', concluir, { once: true });
    });
}

async function abrirCameraInterna(id = osIdAtualFoto || 1) {
    osIdAtualFoto = Number(id || 1);
    const fotosAtuais = document.querySelectorAll(`#fotosContainer_${osIdAtualFoto} .foto-item`).length;
    if (fotosAtuais >= 20) { mostrarToast('Limite de 20 fotos por O.S. atingido.', true); return; }

    if (!navigator.mediaDevices?.getUserMedia) {
        mostrarToast('Este navegador não oferece acesso direto à câmera. A galeria continua disponível.', true);
        return;
    }

    const modal = document.getElementById('modalCameraInterna');
    const video = document.getElementById('videoCamera');
    if (!modal || !video) { mostrarToast('Tela da câmera indisponível.', true); return; }

    const sessao = ++cameraSessaoId;
    pararStreamCameraInterna();
    cameraPreviewsLiberados = false;
    cameraFotosCapturadasSessao = 0;
    cameraProtecaoAgendada = false;

    // A tela aparece imediatamente. O stream pode já ter começado no pointerdown do botão.
    modal.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
    definirEstadoCameraInterna('Abrindo câmera…', true);
    iniciarMonitorOrientacaoCamera();

    try {
        mediaStreamCamera = await obterStreamCameraRapido(osIdAtualFoto);
        if (sessao !== cameraSessaoId) { pararStreamCameraInterna(); return; }

        video.srcObject = mediaStreamCamera;
        // Não esperamos video.play() terminar; ele pode atrasar em alguns Androids.
        try { video.play().catch(() => {}); } catch (_) {}
        await aguardarVideoPronto(video, 2200);
        if (sessao !== cameraSessaoId) { pararStreamCameraInterna(); return; }

        definirEstadoCameraInterna('', false);

        // O rascunho continua protegido, mas só começa depois de o primeiro quadro da câmera aparecer.
        agendarProtecaoCamera(sessao, osIdAtualFoto);

        if (deveLiberarPreviewsParaCamera()) {
            const liberarQuandoLivre = () => {
                if (sessao === cameraSessaoId && mediaStreamCamera) liberarPreviewsBlobTemporarios();
            };
            if (typeof requestIdleCallback === 'function') requestIdleCallback(liberarQuandoLivre, { timeout: 700 });
            else setTimeout(liberarQuandoLivre, 180);
        }
    } catch (err) {
        if (sessao !== cameraSessaoId) return;
        console.error('Erro ao abrir câmera interna:', err);
        registrarErroApp('abrirCameraInterna', err);
        pararStreamCameraInterna();
        await limparMarcadorCapturaCamera();
        if (cameraPreviewsLiberados) await recarregarPreviewsBlobVisiveis(true);
        ocultarModalCameraInterna();

        const nome = String(err?.name || '');
        if (nome === 'NotAllowedError' || nome === 'PermissionDeniedError' || nome === 'SecurityError') {
            mostrarToast('Permissão da câmera negada. Autorize a câmera para o Multi-OS nas permissões do navegador.', true);
        } else if (nome === 'NotFoundError' || nome === 'DevicesNotFoundError') {
            mostrarToast('Nenhuma câmera compatível foi encontrada neste dispositivo.', true);
        } else if (nome === 'NotReadableError' || nome === 'TrackStartError' || nome === 'AbortError') {
            mostrarToast('A câmera está ocupada ou temporariamente indisponível. Feche outro app que esteja usando a câmera e tente novamente.', true);
        } else {
            mostrarToast('Não foi possível iniciar a câmera agora. Tente novamente.', true);
        }
    }
}
async function fecharCameraInterna(limparMarcador = true, recarregarPreviews = true) {
    cameraSessaoId++;
    cameraProtecaoAgendada = false;
    pararStreamCameraInterna();

    const precisaRestaurar = Boolean(recarregarPreviews && cameraPreviewsLiberados);
    if (!precisaRestaurar) ocultarModalCameraInterna();
    else definirEstadoCameraInterna('Voltando ao relatório…', true);

    const tarefas = [];
    if (limparMarcador) tarefas.push(limparMarcadorCapturaCamera());
    if (precisaRestaurar) tarefas.push(recarregarPreviewsBlobVisiveis(true));
    if (tarefas.length) await Promise.allSettled(tarefas);

    if (precisaRestaurar) ocultarModalCameraInterna();
    cameraFotosCapturadasSessao = 0;
    atualizarContadorCameraSessao();
}

async function tirarFotoDoVideo() {
    const video = document.getElementById('videoCamera');
    const btn = document.getElementById('btnCapturarCameraInterna');
    if (!video || !mediaStreamCamera || video.videoWidth <= 0 || video.videoHeight <= 0) {
        mostrarToast('A câmera ainda não está pronta.', true);
        return;
    }
    if (btn?.disabled) return;

    const destinoId = osIdAtualFoto || 1;
    const fotosAtuais = document.querySelectorAll(`#fotosContainer_${destinoId} .foto-item`).length;
    if (fotosAtuais >= 20) {
        mostrarToast('Limite de 20 fotos por O.S. atingido.', true);
        return;
    }
    if (btn) btn.disabled = true;

    try {
        // v78: grava exatamente a orientação visual do aparelho. Se o Android
        // entregar o quadro bruto em retrato enquanto o técnico fotografa deitado,
        // os pixels são girados antes da compressão/armazenamento.
        const { canvas } = criarCanvasFrameCamera(video);
        const blob = await canvasParaBlobJPEG(canvas, FOTO_JPEG_QUALIDADE);
        canvas.width = 1; canvas.height = 1;
        if (!blob) throw new Error('Não foi possível comprimir a foto.');

        const mediaId = await salvarBlobMidia(MEDIA_PHOTO_PREFIX, blob);
        if (mediaId) {
            // Usa o Blob recém-criado como preview imediatamente; o thumbnail menor é criado depois.
            renderFotoItem(destinoId, { mediaId, previewBlob: blob }, '');
            agendarThumbnailFoto(mediaId, blob);
        } else {
            renderFotoItem(destinoId, await blobParaDataUrl(blob), '');
        }

        cancelarAutoSavePendente();
        // Volta imediatamente para a O.S. como na v74. O problema tratado na v76 é a abertura,
        // não o fluxo de captura.
        await fecharCameraInterna(false, true);
        mostrarToast(`Foto capturada e otimizada (${Math.max(1, Math.round(blob.size / 1024))} KB).`);
        Promise.allSettled([limparMarcadorCapturaCamera(), autoSalvarRascunho(true)]).catch(() => {});
    } catch (err) {
        console.error('Erro ao capturar foto interna:', err);
        registrarErroApp('tirarFotoDoVideo', err);
        mostrarToast(err.message || 'Não foi possível capturar a foto.', true);
    } finally {
        if (btn && mediaStreamCamera && !document.getElementById('modalCameraInterna')?.classList.contains('hidden')) btn.disabled = false;
    }
}
function calcularDimensoesCamera(width, height) {
    const CAMERA_MAX_DIM = 1280;
    let w = Math.max(1, Number(width) || 1), h = Math.max(1, Number(height) || 1);
    const fator = Math.min(1, CAMERA_MAX_DIM / Math.max(w, h));
    return { width: Math.max(1, Math.round(w * fator)), height: Math.max(1, Math.round(h * fator)) };
}

function calcularDimensoesFoto(width, height) {
    let w = Math.max(1, Number(width) || 1), h = Math.max(1, Number(height) || 1);
    const fator = Math.min(1, FOTO_MAX_DIM / Math.max(w, h));
    return { width: Math.max(1, Math.round(w * fator)), height: Math.max(1, Math.round(h * fator)) };
}

function canvasParaBlobJPEG(canvas, qualidade = FOTO_JPEG_QUALIDADE) {
    return new Promise(resolve => {
        if (canvas.toBlob) canvas.toBlob(blob => resolve(blob), 'image/jpeg', qualidade);
        else {
            try { fetch(canvas.toDataURL('image/jpeg', qualidade)).then(r => r.blob()).then(resolve).catch(() => resolve(null)); }
            catch (_) { resolve(null); }
        }
    });
}

async function lerDimensoesImagemCabecalho(file) {
    try {
        const tipo = String(file?.type || '').toLowerCase();
        if (tipo === 'image/png') {
            const b = new Uint8Array(await file.slice(0, 32).arrayBuffer());
            if (b.length >= 24 && b[0]===0x89 && b[1]===0x50 && b[2]===0x4e && b[3]===0x47) {
                const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
                return { width: dv.getUint32(16), height: dv.getUint32(20) };
            }
        }
        // A câmera nativa do Android normalmente devolve JPEG. Lemos só o cabeçalho,
        // sem decodificar a foto de 48/50 MP inteira na memória.
        if (tipo.includes('jpeg') || tipo.includes('jpg') || !tipo) {
            const b = new Uint8Array(await file.slice(0, Math.min(file.size, 512 * 1024)).arrayBuffer());
            if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
            let i = 2;
            while (i + 9 < b.length) {
                if (b[i] !== 0xff) { i++; continue; }
                const marker = b[i+1]; i += 2;
                if (marker === 0xd8 || marker === 0xd9) continue;
                if (i + 1 >= b.length) break;
                const len = (b[i] << 8) | b[i+1];
                if (len < 2 || i + len > b.length) break;
                const sof = (marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7) || (marker >= 0xc9 && marker <= 0xcb) || (marker >= 0xcd && marker <= 0xcf);
                if (sof && len >= 7) {
                    const h = (b[i+3] << 8) | b[i+4];
                    const w = (b[i+5] << 8) | b[i+6];
                    if (w && h) return { width: w, height: h };
                }
                i += len;
            }
        }
    } catch (_) {}
    return null;
}

async function comprimirComImageBitmap(file, dims) {
    if (typeof createImageBitmap !== 'function' || !dims?.width || !dims?.height) return null;
    const alvo = calcularDimensoesFoto(dims.width, dims.height);
    let bitmap = null;
    try {
        bitmap = await createImageBitmap(file, {
            resizeWidth: alvo.width,
            resizeHeight: alvo.height,
            resizeQuality: 'medium',
            imageOrientation: 'from-image'
        });
        // O bitmap pode trocar largura/altura depois de aplicar a orientação EXIF.
        // Usar as dimensões reais evita esticar ou regravar a foto na orientação errada.
        const saida = calcularDimensoesFoto(bitmap.width, bitmap.height);
        const canvas = document.createElement('canvas');
        canvas.width = saida.width; canvas.height = saida.height;
        const ctx = canvas.getContext('2d', { alpha: false });
        if (!ctx) throw new Error('Canvas indisponível.');
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, saida.width, saida.height);
        ctx.drawImage(bitmap, 0, 0, saida.width, saida.height);
        return await canvasParaBlobJPEG(canvas, FOTO_JPEG_QUALIDADE);
    } catch (e) {
        console.warn('Redução antecipada via ImageBitmap indisponível; usando fallback.', e);
        return null;
    } finally {
        try { bitmap?.close?.(); } catch (_) {}
    }
}

async function comprimirImagemParaBlob(file) {
    if (!file?.type?.startsWith('image/')) throw new Error('Selecione um ficheiro de imagem válido.');

    // Caminho preferencial: descobre as dimensões no cabeçalho e pede ao navegador
    // para devolver um bitmap já reduzido. Isso evita o pico de RAM causado por
    // decodificar uma foto enorme e só depois diminuir no canvas.
    const dims = await lerDimensoesImagemCabecalho(file);
    const otimizado = await comprimirComImageBitmap(file, dims);
    if (otimizado) return otimizado;

    // Fallback compatível para navegadores que não suportam createImageBitmap com resize.
    const objectUrl = URL.createObjectURL(file);
    try {
        const img = await new Promise((resolve, reject) => {
            const el = new Image();
            el.onload = () => resolve(el);
            el.onerror = () => reject(new Error('Não foi possível ler a imagem.'));
            el.src = objectUrl;
        });
        const { width, height } = calcularDimensoesFoto(img.naturalWidth || img.width, img.naturalHeight || img.height);
        const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
        const ctx = canvas.getContext('2d', { alpha: false });
        if (!ctx) throw new Error('Canvas indisponível.');
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, width, height); ctx.drawImage(img, 0, 0, width, height);
        const blob = await canvasParaBlobJPEG(canvas, FOTO_JPEG_QUALIDADE);
        if (!blob) throw new Error('Não foi possível comprimir a imagem.');
        return blob;
    } finally { URL.revokeObjectURL(objectUrl); }
}

async function processarFicheiroImagem(id, file, origem = 'galeria') {
    try {
        const blobComprimido = await comprimirImagemParaBlob(file);
        const mediaId = await salvarBlobMidia(MEDIA_PHOTO_PREFIX, blobComprimido);
        if (mediaId) {
            renderFotoItem(id, { mediaId }, '');
            agendarThumbnailFoto(mediaId, blobComprimido);
        } else {
            renderFotoItem(id, await blobParaDataUrl(blobComprimido), '');
        }
        // A foto já está segura no armazenamento; persiste também a referência no rascunho.
        await autoSalvarRascunho(true);
        mostrarToast(`Foto otimizada (${Math.max(1, Math.round(blobComprimido.size / 1024))} KB).`);
    } catch (e) {
        console.error('Erro ao processar foto:', e); registrarErroApp('processarFicheiroImagem', e);
        mostrarToast(e.message || 'Não foi possível processar a imagem.', true);
    } finally {
        if (origem === 'camera') await limparMarcadorCapturaCamera();
    }
}

async function verificarRetornoCapturaPendente() {
    if (typeof localforage === 'undefined') return false;
    try {
        const pending = await localforage.getItem(CAMERA_PENDING_KEY);
        if (!pending) return false;
        osIdAtualFoto = Number(pending.osId || 1);
        const idade = Date.now() - Number(pending.iniciadoEm || 0);
        const draft = idLocalSeguro(String(pending.documentoId || '')) ? await obterRascunhoDocumento(String(pending.documentoId)) : await localforage.getItem('draft_os');
        let recuperado = false;
        if (draft?.ordens?.length && idade >= 0 && idade <= CAMERA_RESTORE_MAX_AGE_MS) {
            await restaurarDadosParaFormulario(draft);
            mostrarToast('O Android reiniciou o app durante o uso da câmera. Sua O.S. foi recuperada automaticamente.');
            recuperado = true;
        }
        await localforage.removeItem(CAMERA_PENDING_KEY);
        return recuperado;
    } catch (e) {
        console.error('Falha ao recuperar retorno da câmera:', e);
        registrarErroApp('verificarRetornoCapturaPendente', e);
        return false;
    }
}

async function carregarPreviewFotoBlob(img, mediaId) {
    const resultado = await obterBlobPreviewFoto(mediaId);
    const blob = resultado?.blob;
    if (!blob || !String(blob.type || '').startsWith('image/')) { img.alt = 'Foto indisponível'; return; }
    const url = URL.createObjectURL(blob);
    const anterior = img.dataset.objectUrl;
    if (anterior) URL.revokeObjectURL(anterior);
    img.dataset.objectUrl = url;
    img.dataset.previewThumbnail = resultado.thumbnail ? '1' : '0';
    img.src = url;
}

function renderFotoItem(id, fonte, desc) {
    const mediaId = fonte && typeof fonte === 'object' ? String(fonte.mediaId || '') : '';
    const previewBlob = fonte && typeof fonte === 'object' && fonte.previewBlob instanceof Blob ? fonte.previewBlob : null;
    const base64 = typeof fonte === 'string' ? fonte : String(fonte?.b64 || '');
    if (!mediaId && !dataUrlImagemSegura(base64)) { console.warn('Imagem ignorada: formato inválido.'); return; }
    const div = document.createElement('div'); div.className = 'foto-item flex flex-col bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden relative group';
    div.innerHTML = `
        <input type="hidden" class="foto-media-id" value="${escapeHTML(mediaId)}">
        <input type="hidden" class="foto-b64" value="${mediaId ? '' : base64}">
        <div class="relative w-full aspect-video bg-gray-100">
            <img src="${mediaId ? '' : base64}" alt="Evidência fotográfica" class="w-full h-full object-cover">
            <button type="button" onclick="removerFotoItem(this)" aria-label="Remover foto" title="Remover foto" class="absolute top-2 right-2 bg-white/90 text-red-600 p-2 rounded-lg shadow backdrop-blur-sm hover:bg-red-50 transition-colors">
                <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"></path></svg>
            </button>
        </div>
        <div class="p-2 border-t border-gray-100">
            <textarea rows="2" placeholder="Descreva a foto (obrigatório para PDF)..." class="foto-desc w-full border-0 p-1 text-xs outline-none resize-none bg-transparent focus:ring-0 text-gray-700 font-medium">${escapeHTML(desc)}</textarea>
        </div>`;
    document.getElementById(`fotosContainer_${id}`).appendChild(div);
    if (mediaId) {
        const img = div.querySelector('img');
        if (previewBlob) {
            const url = URL.createObjectURL(previewBlob);
            img.dataset.objectUrl = url;
            img.dataset.previewThumbnail = '0';
            img.src = url;
        } else {
            carregarPreviewFotoBlob(img, mediaId).catch(e => console.warn('Preview de foto indisponível:', e));
        }
    }
    marcarFormularioAlterado();
}

function removerFotoItem(botao) {
    const item = botao?.closest('.foto-item');
    if (!item) return;
    const img = item.querySelector('img');
    if (img?.dataset.objectUrl) URL.revokeObjectURL(img.dataset.objectUrl);
    item.remove();
    marcarFormularioAlterado();
}

async function processarAnexo(id, input) {
    const file = input.files?.[0]; if (!file) { removerAnexo(id); return; }
    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) { mostrarToast('Selecione um PDF válido.', true); input.value = ''; return; }
    if (file.size > ANEXO_PDF_MAX_BYTES) { mostrarToast(`PDF anexo acima de ${Math.round(ANEXO_PDF_MAX_BYTES/1024/1024)} MB. Reduza o ficheiro antes de anexar.`, true); input.value = ''; return; }
    try {
        const cabecalho = await file.slice(0, 8).text();
        if (!cabecalho.startsWith('%PDF-')) throw new Error('O ficheiro selecionado não parece ser um PDF válido.');
        const mediaId = await salvarBlobMidia(MEDIA_PDF_PREFIX, file);
        const mediaEl = document.getElementById(`anexoMediaId_${id}`);
        const b64 = document.getElementById(`anexoBase64_${id}`);
        if (mediaId) {
            if (mediaEl) { mediaEl.value = mediaId; mediaEl.dataset.filename = file.name; }
            if (b64) { b64.value = ''; b64.dataset.filename = file.name; }
        } else {
            const dataUrl = await blobParaDataUrl(file);
            if (!dataUrlPdfSegura(dataUrl)) throw new Error('PDF inválido.');
            if (b64) { b64.value = dataUrl; b64.dataset.filename = file.name; }
            if (mediaEl) { mediaEl.value = ''; mediaEl.dataset.filename = file.name; }
        }
        definirNomeAnexo(id, file.name);
        document.getElementById(`btnRemoverAnexo_${id}`)?.classList.remove('hidden');
        marcarFormularioAlterado();
    } catch (e) {
        console.error('Erro ao anexar PDF:', e); registrarErroApp('processarAnexo', e);
        mostrarToast(e.message || 'Não foi possível ler o PDF anexado.', true);
    } finally { input.value = ''; }
}
function removerAnexo(id) {
    const input = document.getElementById(`anexoInput_${id}`); if (input) input.value = '';
    const mediaEl = document.getElementById(`anexoMediaId_${id}`); if (mediaEl) { mediaEl.value = ''; delete mediaEl.dataset.filename; }
    const b64 = document.getElementById(`anexoBase64_${id}`); if (b64) { b64.value = ''; delete b64.dataset.filename; }
    const nome = document.getElementById(`anexoNome_${id}`); if (nome) { nome.replaceChildren(); nome.classList.add('hidden'); }
    document.getElementById(`btnRemoverAnexo_${id}`)?.classList.add('hidden');
    marcarFormularioAlterado();
}

function parseKmSeguro(valor) {
    const bruto = String(valor ?? '').trim();
    if (!bruto) return null;
    // Aceita decimal com vírgula ou ponto; espaços são ignorados.
    const normalizado = bruto.replace(/\s+/g, '').replace(',', '.');
    if (!/^\d+(?:\.\d+)?$/.test(normalizado)) return NaN;
    const numero = Number(normalizado);
    return Number.isFinite(numero) && numero >= 0 ? numero : NaN;
}

function formatarKm(valor) {
    if (!Number.isFinite(valor)) return '';
    const arredondado = Math.round(valor * 10) / 10;
    return (Number.isInteger(arredondado) ? String(arredondado) : arredondado.toFixed(1)).replace('.', ',');
}

function atualizarTotalKm() {
    // v110: o técnico informa diretamente o KM total. Os campos de saída/chegada
    // permanecem apenas ocultos para preservar O.S. antigas.
    const totalEl = document.getElementById('kmTotal');
    const avisoEl = document.getElementById('kmAviso');
    if (!totalEl) return null;
    const total = parseKmSeguro(totalEl.value);
    const invalido = total !== null && !Number.isFinite(total);
    const mensagem = invalido ? 'Informe o KM total somente com números.' : '';
    if (!invalido && total !== null) totalEl.value = formatarKm(total);
    if (avisoEl) {
        avisoEl.textContent = mensagem;
        avisoEl.classList.toggle('hidden', !mensagem);
    }
    totalEl.classList.toggle('ring-2', Boolean(mensagem));
    totalEl.classList.toggle('ring-red-500', Boolean(mensagem));
    return Number.isFinite(total) ? total : null;
}

function calcularKmTotalLegado(saidaValor, chegadaValor) {
    const saida = parseKmSeguro(saidaValor);
    const chegada = parseKmSeguro(chegadaValor);
    if (!Number.isFinite(saida) || !Number.isFinite(chegada) || chegada < saida) return '';
    return formatarKm(Math.round((chegada - saida) * 10) / 10);
}

function obterResumoKmRodape() {
    // Serviço 100% interno não exige deslocamento: placa/KM não aparecem no PDF.
    if (verificarServicoInternoGlobal()) return '';
    const placa = (document.getElementById('placaVeiculo')?.value || '').trim().toUpperCase();
    const total = parseKmSeguro(document.getElementById('kmTotal')?.value || '');
    const partes = [];
    if (placa) partes.push(`Placa: ${placa}`);
    if (Number.isFinite(total)) partes.push(`KM total: ${formatarKm(total)} km`);
    return partes.join(' | ');
}

function recolherDadosDoFormulario() {
    let dados = { id: documentoAtualId, dataAtualizacao: new Date().toISOString(), tecnico: document.getElementById('tecnico').value, nomeClienteFinal: document.getElementById('nomeClienteFinal').value, cargo: document.getElementById('cargo').value, setor: document.getElementById('setor').value, placaVeiculo: document.getElementById('placaVeiculo')?.value.trim().toUpperCase() || '', kmSaida: document.getElementById('kmSaida')?.value.trim() || '', kmChegada: document.getElementById('kmChegada')?.value.trim() || '', totalKm: document.getElementById('kmTotal')?.value.trim() || '', assinaturaTecnico: padTecnico && !padTecnico.isEmpty() ? padTecnico.toDataURL() : null, assinaturaCliente: padCliente && !padCliente.isEmpty() ? padCliente.toDataURL() : null, ordens: [] };
    document.querySelectorAll('.os-bloco').forEach(b => {
        const id = b.getAttribute('data-id');
        const diasExternos = obterDiasExternosDoBloco(id);
        const primeiroDiaExterno = diasExternos[0] || {};
        const usarCronologiaExterna = !document.getElementById(`cbServInterno_${id}`).checked && !document.getElementById(`cbMontagemSala_${id}`).checked;
        let ordem = {
            cliente: getVal('cliente', id), osNum: getVal('osNum', id), equipamento: getVal('equipamento', id), modelo: getVal('modelo', id), serie: getVal('serie', id), tag: getVal('tag', id), op: getVal('op', id),
            cbOrcamento: document.getElementById(`cbOrcamento_${id}`).checked, cbInstalacao: document.getElementById(`cbInstalacao_${id}`).checked, cbServInterno: document.getElementById(`cbServInterno_${id}`).checked, cbServExterno: document.getElementById(`cbServExterno_${id}`).checked, cbGarantia: document.getElementById(`cbGarantia_${id}`).checked, cbMontagemSala: document.getElementById(`cbMontagemSala_${id}`).checked, cbContrato: !!document.getElementById(`cbContrato_${id}`)?.checked, cbQualificacao: !!document.getElementById(`cbQualificacao_${id}`)?.checked, cbServicoGarantia: !!document.getElementById(`cbServicoGarantia_${id}`)?.checked,
            descricao: getVal('descricao', id), pecas: [], liberacaoObs: getVal('liberacaoObs', id), stOk: document.getElementById(`stOk_${id}`).checked, stRes: document.getElementById(`stRes_${id}`).checked, reSim: document.getElementById(`reSim_${id}`).checked, reNao: document.getElementById(`reNao_${id}`).checked,
            // Compatibilidade: dt/hc/hi/hs/th continuam espelhando o primeiro dia externo.
            dt: usarCronologiaExterna ? (primeiroDiaExterno.data || getVal('dt', id)) : getVal('dt', id), hc: usarCronologiaExterna ? (primeiroDiaExterno.chegada || getVal('hc', id)) : getVal('hc', id), hi: usarCronologiaExterna ? (primeiroDiaExterno.inicio || getVal('hi', id)) : getVal('hi', id), hs: usarCronologiaExterna ? (primeiroDiaExterno.fim || getVal('hs', id)) : getVal('hs', id), th: usarCronologiaExterna ? (primeiroDiaExterno.total || getVal('th', id)) : getVal('th', id), diasExternos,
            hiInterno: getVal('hiInterno', id), hfInterno: getVal('hfInterno', id), thInterno: getVal('thInterno', id), dtInicio: getVal('dtInicio', id), dtFim: getVal('dtFim', id), totalDias: getVal('totalDias', id),
            anexoMediaId: document.getElementById(`anexoMediaId_${id}`)?.value || null,
            anexoBase64: document.getElementById(`anexoBase64_${id}`)?.value || null, 
            anexoNome: document.getElementById(`anexoMediaId_${id}`)?.dataset.filename || document.getElementById(`anexoBase64_${id}`)?.dataset.filename || null, 
            checklist: obterChecklistDoCampo(id),
            fotos: []
        };
        b.querySelectorAll('.peca-row-item').forEach(row => { let q = row.querySelector('.q').value, n = row.querySelector('.n').value, c = row.querySelector('.c').value; if(q || n || c) ordem.pecas.push({ q, n, c }); });
        b.querySelectorAll('.foto-item').forEach(fItem => { const mediaId = fItem.querySelector('.foto-media-id')?.value || ''; const b64 = fItem.querySelector('.foto-b64')?.value || ''; ordem.fotos.push(mediaId ? { mediaId, desc: fItem.querySelector('.foto-desc').value } : { b64, desc: fItem.querySelector('.foto-desc').value }); });
        dados.ordens.push(ordem);
    }); return dados;
}

async function restaurarDadosParaFormulario(doc) {
    if (!validarEstruturaDocumento(doc)) throw new Error('Documento inválido para restauração.');
    if (typeof completarDadosCriticosDocumento === 'function') doc = await completarDadosCriticosDocumento(doc);
    cancelarAutoSavePendente();
    restaurandoDocumento = true;
    formularioSujo = false;
    try {
        // Não troca o formulário enquanto uma assinatura anterior ainda está sendo decodificada.
        await aguardarAssinaturas();
        desbloquearEdicao();
        documentoAtualId = doc.id;
        document.getElementById('listaOrdensServico').innerHTML = '';
        contadorOS = 0;
        if (padTecnico) padTecnico.clear();
        if (padCliente) padCliente.clear();
        if (doc.ordens) for (const o of doc.ordens) adicionarBlocoOS(o);
        ['tecnico','nomeClienteFinal','cargo','setor','placaVeiculo','kmSaida','kmChegada','kmTotal'].forEach(k => { const el = document.getElementById(k); if (el) el.value = doc[k] || ''; });
        const kmTotalEl = document.getElementById('kmTotal');
        if (kmTotalEl && !kmTotalEl.value) kmTotalEl.value = calcularKmTotalLegado(doc.kmSaida, doc.kmChegada);
        atualizarTotalKm();
        await switchTab('novaOs');
        await new Promise(resolve => setTimeout(resolve, 120));

        // v117: dimensiona primeiro e só depois restaura a assinatura.
        // Evita que um resize tardio do Android limpe o desenho recém-carregado.
        const canvasTecRestauro = document.getElementById('canvasTecnico');
        const canvasCliRestauro = document.getElementById('canvasCliente');
        if (canvasTecRestauro && padTecnico) resizeCanvasSeguro(canvasTecRestauro, padTecnico, true);
        if (canvasCliRestauro && padCliente) resizeCanvasSeguro(canvasCliRestauro, padCliente, true);

        if (canvasTecRestauro && padTecnico && dataUrlImagemSegura(doc.assinaturaTecnico)) {
            await carregarAssinaturaPad(padTecnico, doc.assinaturaTecnico);
            if (padTecnico.isEmpty()) await carregarAssinaturaPad(padTecnico, doc.assinaturaTecnico);
        }
        if (canvasCliRestauro && padCliente && dataUrlImagemSegura(doc.assinaturaCliente)) {
            await carregarAssinaturaPad(padCliente, doc.assinaturaCliente);
            if (padCliente.isEmpty()) await carregarAssinaturaPad(padCliente, doc.assinaturaCliente);
            bloquearEdicao();
        }
        kmTotalAlteradoPeloUsuario = false;
        assinaturaTecnicoAlteradaPeloUsuario = false;
        assinaturaClienteAlteradaPeloUsuario = false;
        atualizarVisibilidadeCamposPorBloco();
        formularioSujo = false;
        void atualizarEstadoSalvamentoAtual();
        agendarVerificacaoIntegridadeAtual(250, true);
        return true;
    } finally {
        restaurandoDocumento = false;
    }
}

function verificarServicoInternoGlobal() { return Array.from(document.querySelectorAll('.os-bloco')).every(b => document.getElementById(`cbServInterno_${b.getAttribute('data-id')}`).checked); }
function atualizarVisibilidadeCamposPorBloco() {
    document.querySelectorAll('.os-bloco').forEach(b => {
        const id = b.getAttribute('data-id'); const isInterno = document.getElementById(`cbServInterno_${id}`).checked; const isMontagem = document.getElementById(`cbMontagemSala_${id}`).checked;
        const cData = document.getElementById(`containerDataServico_${id}`);
        const cHoras = document.getElementById(`containerHoras_${id}`);
        const cDiasExternos = document.getElementById(`containerDiasExternos_${id}`);
        const cHorasInterno = document.getElementById(`containerHorasInterno_${id}`);
        const cDias = document.getElementById(`containerDias_${id}`);
        const cReagendar = document.getElementById(`containerReagendar_${id}`);
        if (isMontagem) {
            if(cData) cData.style.display = 'none'; if(cHoras) cHoras.style.display = 'none'; if(cDiasExternos) cDiasExternos.style.display = 'none'; if(cHorasInterno) cHorasInterno.style.display = 'none'; if(cDias) cDias.style.display = 'grid'; calcDias(id); if(cReagendar) cReagendar.style.display = 'block';
        } else if (isInterno) {
            if(cData) cData.style.display = 'grid'; if(cHoras) cHoras.style.display = 'none'; if(cDiasExternos) cDiasExternos.style.display = 'none'; if(cHorasInterno) cHorasInterno.style.display = 'grid'; if(cDias) cDias.style.display = 'none'; calcHInterno(id); if(cReagendar) cReagendar.style.display = 'none'; if(document.getElementById(`reNao_${id}`)) document.getElementById(`reNao_${id}`).checked = true;
        } else {
            // v108: serviço externo usa lista ilimitada de dias. Os campos antigos ficam ocultos
            // e são espelhados no primeiro dia para manter compatibilidade com documentos/backup antigos.
            if(cData) cData.style.display = 'none'; if(cHoras) cHoras.style.display = 'none'; if(cDiasExternos) cDiasExternos.style.display = 'block'; if(cHorasInterno) cHorasInterno.style.display = 'none'; if(cDias) cDias.style.display = 'none'; recalcularResumoDiasExternos(id); if(cReagendar) cReagendar.style.display = 'block';
        }
    }); atualizarVisibilidadeClienteGeral();
}
function atualizarVisibilidadeClienteGeral() {
    const isInterno = verificarServicoInternoGlobal();
    const controleKm = document.getElementById('controleKmContainer');
    if (controleKm) controleKm.style.display = isInterno ? 'none' : 'block';
    if (document.getElementById('secaoClienteContainer')) { if (isInterno) { document.getElementById('secaoClienteContainer').style.display = 'none'; if(padCliente) padCliente.clear(); } else { document.getElementById('secaoClienteContainer').style.display = 'block'; setTimeout(() => { resizeCanvasSeguro(document.getElementById('canvasCliente'), padCliente); }, 50); } }
}


async function carregarAssinaturaPad(pad, dataUrl) {
    if (!pad || !dataUrl) return;
    const tarefa = Promise.resolve().then(() => pad.fromDataURL(dataUrl));
    pad.carregamentoAssinatura = tarefa;
    try { await tarefa; }
    finally { if (pad.carregamentoAssinatura === tarefa) pad.carregamentoAssinatura = null; }
}

async function aguardarAssinaturas() {
    const pendentes = [padTecnico, padCliente, padExpandido]
        .map(pad => pad?.carregamentoAssinatura)
        .filter(Boolean);
    if (pendentes.length) await Promise.all(pendentes);
}

function abrirModalAssinatura(alvo) {
    alvoAssinaturaAtual = alvo;
    document.getElementById('tituloModalAssinatura').textContent = alvo === 'tecnico' ? 'Assinatura (Técnico)' : 'Assinatura (Cliente)';
    document.getElementById('modalAssinaturaExpandida').classList.remove('hidden'); document.body.style.overflow = 'hidden';
    setTimeout(() => { if(padExpandido) padExpandido.clear(); resizeCanvasSeguro(document.getElementById('canvasExpandido'), padExpandido, true); const padFonte = alvo === 'tecnico' ? padTecnico : padCliente; if (padExpandido && padFonte && !padFonte.isEmpty()) padExpandido.fromDataURL(padFonte.toDataURL()); }, 50);
}

function abrirAssinaturaPeloPreview(alvo) {
    assinaturaAbertaPeloPreview = true;
    abrirModalAssinatura(alvo);
}

function fecharModalAssinatura(manterOrigemPreview = false) {
    document.getElementById('modalAssinaturaExpandida').classList.add('hidden');
    const previewAberto = !document.getElementById('modalPreviewPDF')?.classList.contains('hidden');
    document.body.style.overflow = previewAberto ? 'hidden' : '';
    if (!manterOrigemPreview) assinaturaAbertaPeloPreview = false;
}
function limparPadExpandido() { if(padExpandido) padExpandido.clear(); }

async function confirmarAssinaturaExpandida() {
    const veioDoPreview = assinaturaAbertaPeloPreview;
    const alvoConfirmado = alvoAssinaturaAtual;
    const padDestino = alvoConfirmado === 'tecnico' ? padTecnico : padCliente;
    const canvasEl = alvoConfirmado === 'tecnico' ? document.getElementById('canvasTecnico') : document.getElementById('canvasCliente');
    if (padExpandido && padDestino) {
        resizeCanvasSeguro(canvasEl, padDestino, true);
        if (padExpandido.isEmpty()) {
            padDestino.clear();
            if (alvoConfirmado === 'cliente') desbloquearEdicao();
        } else {
            padDestino.clear();
            await carregarAssinaturaPad(padDestino, padExpandido.toDataURL());
            if (alvoConfirmado === 'cliente') bloquearEdicao();
        }
    }
    fecharModalAssinatura(true);
    assinaturaAbertaPeloPreview = false;
    if (alvoConfirmado === 'tecnico' && typeof assinaturaTecnicoAlteradaPeloUsuario !== 'undefined') assinaturaTecnicoAlteradaPeloUsuario = true;
    if (alvoConfirmado === 'cliente' && typeof assinaturaClienteAlteradaPeloUsuario !== 'undefined') assinaturaClienteAlteradaPeloUsuario = true;
    if (typeof marcarFormularioAlterado === 'function') marcarFormularioAlterado();
    // Na pré-visualização a assinatura aparece no mesmo instante em que o modal fecha.
    // O salvamento e a sincronização do PDF continuam sem bloquear a leitura do cliente.
    if (veioDoPreview) aplicarAssinaturaVisualImediataPreview(alvoConfirmado);
    try { await autoSalvarRascunho(true); } catch (_) {}
    if (veioDoPreview) void atualizarPreviewAposAssinatura(alvoConfirmado);
}

function toggleLock(locked) {
    document.querySelectorAll('#listaOrdensServico input, #listaOrdensServico textarea, #listaOrdensServico select, #listaOrdensServico button, #tecnico, #nomeClienteFinal, #cargo, #setor, #placaVeiculo, #kmSaida, #kmChegada, #kmTotal, #btnAddOs').forEach(el => { el.disabled = locked; locked ? el.classList.add('opacity-50', 'pointer-events-none') : el.classList.remove('opacity-50', 'pointer-events-none'); });
    if(document.getElementById('lockStatus')) { document.getElementById('lockStatus').textContent = locked ? "BLOQUEADO" : "EDITÁVEL"; document.getElementById('lockStatus').className = locked ? "text-[10px] font-bold text-red-600 uppercase tracking-wider bg-red-50 px-2 py-1 rounded" : "text-[10px] font-bold text-blue-600 uppercase tracking-wider bg-blue-50 px-2 py-1 rounded"; }
}
function bloquearEdicao() { toggleLock(true); mostrarToast('Formulário selado pela Assinatura do Cliente.'); }
function desbloquearEdicao() { toggleLock(false); }
function limparAssinatura(pad, isCliente = false) {
    if (pad) pad.clear();
    if (pad === padTecnico && typeof assinaturaTecnicoAlteradaPeloUsuario !== 'undefined') assinaturaTecnicoAlteradaPeloUsuario = true;
    if ((pad === padCliente || isCliente) && typeof assinaturaClienteAlteradaPeloUsuario !== 'undefined') assinaturaClienteAlteradaPeloUsuario = true;
    if (isCliente) desbloquearEdicao();
    if (typeof marcarFormularioAlterado === 'function') marcarFormularioAlterado();
    autoSalvarRascunho();
}

async function switchTab(tabId) {
    document.querySelectorAll('.tab-content').forEach(el => el.classList.add('hidden')); 
    document.getElementById(tabId).classList.remove('hidden');
    
    document.querySelectorAll('.nav-btn').forEach(btn => { btn.classList.remove('border-blue-500', 'text-white', 'bg-gray-800/50'); btn.classList.add('border-transparent', 'text-gray-400'); });
    const activeBtn = document.getElementById(`btnNav${tabId.charAt(0).toUpperCase() + tabId.slice(1)}`);
    if(activeBtn) { activeBtn.classList.remove('border-transparent', 'text-gray-400'); activeBtn.classList.add('border-blue-500', 'text-white', 'bg-gray-800/50'); }

    if(tabId === 'historico') { await carregarHistorico(); atualizarIndicadorArmazenamento(); } 
    else if (tabId === 'bancoHoras') { renderTabelaBancoHoras(); } 
    else if(tabId === 'novaOs') setTimeout(() => { resizeCanvasSeguro(document.getElementById('canvasTecnico'), padTecnico); resizeCanvasSeguro(document.getElementById('canvasCliente'), padCliente); }, 50);
    window.scrollTo(0, 0);
}

async function iniciarNovaOS(forcarDescartarRascunho = false) {
    if (!forcarDescartarRascunho && !await confirmarSaidaComAlteracoes(null)) return false;
    const idAnterior = documentoAtualId;
    cancelarAutoSavePendente(); salvamentoManualEmAndamento = true; restaurandoDocumento = true;
    try {
        documentoAtualId = novoIdLocal(); document.getElementById('listaOrdensServico').innerHTML = ''; contadorOS = 0;
        if(padTecnico) padTecnico.clear(); if(padCliente) padCliente.clear(); adicionarBlocoOS(); document.getElementById('tecnico').value = ''; ['nomeClienteFinal','cargo','setor','placaVeiculo','kmSaida','kmChegada','kmTotal'].forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
        const kmAviso = document.getElementById('kmAviso'); if (kmAviso) { kmAviso.textContent = ''; kmAviso.classList.add('hidden'); }
        desbloquearEdicao(); switchTab('novaOs'); atualizarVisibilidadeCamposPorBloco();
        // Em exclusões internas o rascunho antigo também deve sair. Ao iniciar manualmente uma nova O.S.,
        // um rascunho salvo da anterior continua disponível pela sua chave própria.
        if (forcarDescartarRascunho && typeof localforage !== 'undefined') await removerRascunhoPersistente(idAnterior);
        if (document.getElementById('buscaHistorico')) document.getElementById('buscaHistorico').value = '';
        formularioSujo = false;
        kmTotalAlteradoPeloUsuario = false;
        assinaturaTecnicoAlteradaPeloUsuario = false;
        assinaturaClienteAlteradaPeloUsuario = false;
        atualizarIndicadorRascunho('Nova O.S. — ainda não salva', 'edicao');
        atualizarIndicadorIntegridadeMidias({ ok:true, total:0, protegidas:0, faltantes:[] });
        ultimoResultadoIntegridadeMidias = null; ultimaVerificacaoMidiasTs = 0;
        return true;
    } catch(e) { console.error(e); mostrarToast('Não foi possível iniciar uma nova O.S. com segurança.', true); return false; }
    finally { restaurandoDocumento = false; salvamentoManualEmAndamento = false; }
}

function adicionarBlocoOS(dados = null) {
    contadorOS++;
    const id = contadorOS;
    const dataHoje = dataLocalISO();

    // Ao adicionar manualmente uma nova O.S. ao mesmo documento, herda
    // Cliente e Nº da O.S. da primeira folha. Na restauração de documentos
    // salvos, os valores próprios de cada O.S. continuam sendo respeitados.
    let clienteInicial = dados?.cliente ? String(dados.cliente) : '';
    let osManualValue = dados?.osNum ? String(dados.osNum) : '';
    if (!dados && id > 1) {
        const primeiraOs = document.querySelector('.os-bloco');
        if (primeiraOs) {
            const origemId = primeiraOs.getAttribute('data-id');
            clienteInicial = getVal('cliente', origemId);
            osManualValue = getVal('osNum', origemId);
        }
    }
    const btnRemover = id > 1 ? `<button type="button" onclick="this.closest('.os-bloco').remove(); atualizarVisibilidadeCamposPorBloco(); autoSalvarRascunho();" class="text-gray-400 hover:text-red-600 transition-colors p-2"><svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"></path></svg></button>` : '';
    const bloco = document.createElement('div'); bloco.className = "os-bloco bg-white border border-gray-200 rounded-xl shadow-md overflow-hidden relative transition-all"; bloco.setAttribute('data-id', id);
    
    const genToggle = (tid, label, checked, oc = false) => `
        <label class="cursor-pointer relative">
            <input type="checkbox" id="${tid}_${id}" ${checked ? 'checked' : ''} ${oc ? 'onchange="atualizarVisibilidadeCamposPorBloco()"' : ''} class="peer sr-only">
            <div class="natureza-servico-option px-3 py-3 rounded-lg border border-gray-200 bg-gray-50 text-gray-500 text-sm font-bold peer-checked:bg-blue-600 peer-checked:text-white peer-checked:border-blue-600 peer-checked:shadow-md transition-all text-center select-none">
                ${label}
            </div>
        </label>`;

    bloco.innerHTML = `
        <div class="bg-gray-800 text-white px-5 py-3 flex justify-between items-center">
            <h3 class="font-bold tracking-wider text-sm uppercase flex items-center gap-2"><svg class="w-5 h-5 text-blue-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"></path></svg> O.S. #${id}</h3>
            ${btnRemover}
        </div>
        
        <div class="p-5 space-y-6">
            <div>
                <h4 class="text-xs font-bold text-gray-400 uppercase tracking-widest mb-3 border-b border-gray-100 pb-1">Dados Base</h4>
                <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div><label class="block text-xs font-bold text-gray-600 mb-1">Cliente / Empresa <span class="text-red-500">*</span></label><input type="text" id="cliente_${id}" value="${escapeHTML(clienteInicial)}" required class="w-full border border-gray-300 p-2.5 rounded-lg bg-gray-50 outline-none focus:ring-2 focus:ring-blue-500 transition font-medium"></div>
                    <div><label class="block text-xs font-bold text-gray-600 mb-1">OS Nº <span class="text-red-500">*</span></label><input type="text" id="osNum_${id}" value="${escapeHTML(osManualValue)}" required placeholder="Ex: 10293" class="w-full border border-gray-300 p-2.5 rounded-lg bg-gray-50 outline-none focus:ring-2 focus:ring-blue-500 transition font-mono font-bold text-blue-800"></div>
                </div>
            </div>

            <div>
                <h4 class="text-xs font-bold text-gray-400 uppercase tracking-widest mb-3 border-b border-gray-100 pb-1">Equipamento</h4>
                <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div class="col-span-1 md:col-span-2"><label class="block text-xs font-bold text-gray-600 mb-1">Máquina / Equip.</label><input type="text" id="equipamento_${id}" class="w-full border border-gray-300 p-2.5 rounded-lg bg-gray-50 outline-none focus:ring-2 focus:ring-blue-500"></div>
                    <div class="col-span-1 md:col-span-2"><label class="block text-xs font-bold text-gray-600 mb-1">Modelo</label><input type="text" id="modelo_${id}" class="w-full border border-gray-300 p-2.5 rounded-lg bg-gray-50 outline-none focus:ring-2 focus:ring-blue-500"></div>
                    <div><label class="block text-xs font-bold text-gray-600 mb-1">Nº Série</label><input type="text" id="serie_${id}" class="w-full border border-gray-300 p-2.5 rounded-lg bg-gray-50 outline-none focus:ring-2 focus:ring-blue-500"></div>
                    <div><label class="block text-xs font-bold text-gray-600 mb-1">Tag</label><input type="text" id="tag_${id}" class="w-full border border-gray-300 p-2.5 rounded-lg bg-gray-50 outline-none focus:ring-2 focus:ring-blue-500"></div>
                    <div class="col-span-1 md:col-span-2"><label class="block text-xs font-bold text-gray-600 mb-1">Número de OP <span class="text-gray-400 font-normal">(opcional)</span></label><input type="text" id="op_${id}" maxlength="60" placeholder="Ex: OP 123456" class="w-full border border-gray-300 p-2.5 rounded-lg bg-gray-50 outline-none focus:ring-2 focus:ring-blue-500 font-mono"></div>
                </div>
            </div>

            <div>
                <h4 class="text-xs font-bold text-gray-400 uppercase tracking-widest mb-3 border-b border-gray-100 pb-1">Natureza do Serviço</h4>
                <div class="grid grid-cols-2 md:grid-cols-4 gap-3">
                    ${genToggle('cbOrcamento', 'Orçamento', false)}
                    ${genToggle('cbInstalacao', 'Instalação', false, true)}
                    ${genToggle('cbServInterno', 'Serv. Interno', true, true)}
                    ${genToggle('cbServExterno', 'Serv. Externo', false, true)}
                    ${genToggle('cbGarantia', 'Equipamento em Garantia', false)}
                    ${genToggle('cbMontagemSala', 'Montagem Sala', false, true)}
                    ${genToggle('cbContrato', 'Contrato', false)}
                    ${genToggle('cbQualificacao', 'Qualificação', false)}
                    ${genToggle('cbServicoGarantia', 'Serviço em Garantia', false)}
                </div>
            </div>

            <div>
                <h4 class="text-xs font-bold text-gray-400 uppercase tracking-widest mb-3 border-b border-gray-100 pb-1">Detalhes e Liberação</h4>
                <textarea id="descricao_${id}" rows="3" placeholder="Descreva o serviço realizado..." class="w-full border border-gray-300 p-3 rounded-lg bg-gray-50 outline-none focus:ring-2 focus:ring-blue-500 mb-4"></textarea>
                
                <div class="bg-gray-50 p-4 rounded-xl border border-gray-200">
                    <input type="text" id="liberacaoObs_${id}" value="Liberado para uso, teste operacional ok" class="w-full border border-gray-300 p-2.5 rounded-lg mb-4 text-sm outline-none focus:ring-2 focus:ring-blue-500">
                    <div class="flex flex-col sm:flex-row gap-6">
                        <div class="flex-1">
                            <span class="block text-[10px] font-bold text-gray-500 uppercase tracking-widest mb-2">Status Operacional</span>
                            <div class="flex p-1 bg-gray-200/80 rounded-lg">
                                <label class="flex-1 text-center cursor-pointer"><input type="radio" name="st_${id}" id="stOk_${id}" checked class="peer sr-only"><div class="py-2 rounded-md text-xs font-bold text-gray-500 peer-checked:bg-blue-600 peer-checked:text-white transition-all">OK</div></label>
                                <label class="flex-1 text-center cursor-pointer"><input type="radio" name="st_${id}" id="stRes_${id}" class="peer sr-only"><div class="py-2 rounded-md text-xs font-bold text-gray-500 peer-checked:bg-amber-500 peer-checked:text-white transition-all">Restrição</div></label>
                            </div>
                        </div>
                        <div class="flex-1" id="containerReagendar_${id}">
                            <span class="block text-[10px] font-bold text-gray-500 uppercase tracking-widest mb-2">Reagendar Visita</span>
                            <div class="flex p-1 bg-gray-200/80 rounded-lg">
                                <label class="flex-1 text-center cursor-pointer"><input type="radio" name="re_${id}" id="reSim_${id}" class="peer sr-only"><div class="py-2 rounded-md text-xs font-bold text-gray-500 peer-checked:bg-amber-500 peer-checked:text-white transition-all">Sim</div></label>
                                <label class="flex-1 text-center cursor-pointer"><input type="radio" name="re_${id}" id="reNao_${id}" checked class="peer sr-only"><div class="py-2 rounded-md text-xs font-bold text-gray-500 peer-checked:bg-gray-500 peer-checked:text-white transition-all">Não</div></label>
                            </div>
                        </div>
                    </div>
                </div>
            </div>

            <div class="bg-blue-50/70 border border-blue-200 rounded-xl p-4">
                <div class="flex items-start gap-3 mb-3">
                    <div class="w-9 h-9 rounded-lg bg-blue-600 text-white flex items-center justify-center shrink-0">
                        <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4"></path></svg>
                    </div>
                    <div class="flex-1">
                        <h4 class="text-xs font-black text-blue-900 uppercase tracking-widest">Checklist Preventiva</h4>
                        <p class="text-xs text-blue-700 mt-1">Selecione o formulário do equipamento. Os dados da O.S. serão usados automaticamente no cabeçalho do checklist.</p>
                    </div>
                </div>
                <div class="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-2">
                    <select id="checklistModelo_${id}" onchange="alterarModeloChecklist(${id})" class="w-full border border-blue-200 bg-white p-2.5 rounded-lg text-sm font-semibold text-gray-700 outline-none focus:ring-2 focus:ring-blue-500">${opcoesChecklistHtml(dados?.checklist?.modeloId || '')}</select>
                    <button type="button" id="btnAbrirChecklist_${id}" onclick="abrirChecklist(${id})" class="px-4 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-sm font-bold shadow transition-colors">Preencher Checklist</button>
                </div>
                <input type="hidden" id="checklistData_${id}">
                <div id="checklistResumo_${id}" class="text-xs text-gray-500 mt-2">Nenhum checklist selecionado.</div>
            </div>

            <div>
                <h4 class="text-xs font-bold text-gray-400 uppercase tracking-widest mb-3 border-b border-gray-100 pb-1">PEÇA</h4>
                <div id="pecasContainer_${id}" class="space-y-2 mb-3"></div>
                <button type="button" onclick="addPecaRow(${id})" class="text-blue-600 text-sm font-bold flex items-center gap-1 hover:text-blue-800"><svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4v16m8-8H4"></path></svg> Nova Peça</button>
            </div>

            <div>
                <h4 class="text-xs font-bold text-gray-400 uppercase tracking-widest mb-3 border-b border-gray-100 pb-1">Cronometria</h4>

                <!-- Campos legados: permanecem no DOM para compatibilidade, mas o serviço externo v108 usa diasExternos. -->
                <div id="containerDataServico_${id}" class="grid grid-cols-1 gap-3 bg-white p-3 border border-gray-200 rounded-lg shadow-sm mb-3">
                    <div><label class="block text-[10px] font-bold text-gray-500 uppercase mb-1">Data</label><input type="date" id="dt_${id}" value="${dataHoje}" class="w-full border-0 bg-gray-50 p-2 rounded text-sm outline-none focus:ring-1 focus:ring-blue-500 font-mono"></div>
                </div>

                <div id="containerHoras_${id}" class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 bg-white p-3 border border-gray-200 rounded-lg shadow-sm">
                    <div class="min-w-0"><label class="block text-[10px] font-bold text-gray-500 uppercase mb-1">Chegada ao cliente</label><input type="time" id="hc_${id}" class="native-time-safe w-full min-w-0 max-w-full border-0 bg-gray-50 p-2 rounded text-sm outline-none focus:ring-1 focus:ring-blue-500 font-mono" onchange="calcH(${id})"></div>
                    <div class="min-w-0"><label class="block text-[10px] font-bold text-gray-500 uppercase mb-1">Início do trabalho</label><input type="time" id="hi_${id}" class="native-time-safe w-full min-w-0 max-w-full border-0 bg-gray-50 p-2 rounded text-sm outline-none focus:ring-1 focus:ring-blue-500 font-mono"></div>
                    <div class="min-w-0"><label class="block text-[10px] font-bold text-gray-500 uppercase mb-1">Finalização</label><input type="time" id="hs_${id}" class="native-time-safe w-full min-w-0 max-w-full border-0 bg-gray-50 p-2 rounded text-sm outline-none focus:ring-1 focus:ring-blue-500 font-mono" onchange="calcH(${id})"></div>
                    <div><label class="block text-[10px] font-bold text-gray-500 uppercase mb-1">Total Horas</label><input type="text" id="th_${id}" class="w-full border-0 bg-gray-100 p-2 rounded text-sm text-blue-700 font-black font-mono text-center" readonly></div>
                </div>

                <div id="containerDiasExternos_${id}" class="dias-externos-card bg-white p-3 border border-gray-200 rounded-xl shadow-sm" style="display:none;">
                    <div class="flex items-center justify-between gap-3 mb-3">
                        <div>
                            <div class="text-xs font-black text-gray-700 uppercase tracking-wider">Dias no cliente</div>
                            <div class="text-[10px] text-gray-400 mt-0.5">Adicione quantos dias forem necessários para esta O.S.</div>
                        </div>
                        <button type="button" onclick="adicionarDiaExterno(${id})" class="px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold whitespace-nowrap">+ Adicionar dia</button>
                    </div>
                    <div id="diasExternosLista_${id}" class="space-y-3"></div>
                    <div class="dias-externos-resumo grid grid-cols-2 gap-3 mt-3 pt-3 border-t border-gray-200">
                        <div class="rounded-lg bg-gray-50 px-3 py-2">
                            <div class="text-[10px] font-bold text-gray-500 uppercase">Total de dias</div>
                            <div id="totalDiasExternos_${id}" class="text-lg font-black text-gray-800">1 dia</div>
                        </div>
                        <div class="rounded-lg bg-blue-50 px-3 py-2">
                            <div class="text-[10px] font-bold text-blue-600 uppercase">Total geral de horas</div>
                            <div id="totalHorasExternas_${id}" class="text-lg font-black text-blue-700 font-mono">00:00</div>
                        </div>
                    </div>
                </div>

                <div id="containerHorasInterno_${id}" class="grid grid-cols-1 md:grid-cols-3 gap-3 bg-white p-3 border border-gray-200 rounded-lg shadow-sm" style="display:none;">
                    <div class="min-w-0"><label class="block text-[10px] font-bold text-gray-500 uppercase mb-1">Início</label><input type="time" id="hiInterno_${id}" class="native-time-safe w-full min-w-0 max-w-full border-0 bg-gray-50 p-2 rounded text-sm outline-none focus:ring-1 focus:ring-blue-500 font-mono" onchange="calcHInterno(${id})"></div>
                    <div class="min-w-0"><label class="block text-[10px] font-bold text-gray-500 uppercase mb-1">Fim</label><input type="time" id="hfInterno_${id}" class="native-time-safe w-full min-w-0 max-w-full border-0 bg-gray-50 p-2 rounded text-sm outline-none focus:ring-1 focus:ring-blue-500 font-mono" onchange="calcHInterno(${id})"></div>
                    <div><label class="block text-[10px] font-bold text-gray-500 uppercase mb-1">Total de horas</label><input type="text" id="thInterno_${id}" class="w-full border-0 bg-gray-100 p-2 rounded text-sm text-blue-700 font-black font-mono text-center" readonly></div>
                </div>

                <div id="containerDias_${id}" class="grid grid-cols-1 md:grid-cols-3 gap-3 bg-white p-3 border border-gray-200 rounded-lg shadow-sm" style="display:none;">
                    <div><label class="block text-[10px] font-bold text-gray-500 uppercase mb-1">Data Início</label><input type="date" id="dtInicio_${id}" value="${dataHoje}" class="w-full border-0 bg-gray-50 p-2 rounded text-sm outline-none focus:ring-1 focus:ring-blue-500 font-mono" onchange="calcDias(${id})"></div>
                    <div><label class="block text-[10px] font-bold text-gray-500 uppercase mb-1">Data Final</label><input type="date" id="dtFim_${id}" value="${dataHoje}" class="w-full border-0 bg-gray-50 p-2 rounded text-sm outline-none focus:ring-1 focus:ring-blue-500 font-mono" onchange="calcDias(${id})"></div>
                    <div><label class="block text-[10px] font-bold text-gray-500 uppercase mb-1">Total Dias</label><input type="text" id="totalDias_${id}" value="1 dia(s)" class="w-full border-0 bg-gray-100 p-2 rounded text-sm text-blue-700 font-black font-mono text-center" readonly></div>
                </div>
            </div>

            <div class="pt-4 border-t border-gray-100">
                <div class="flex justify-between items-center mb-4">
                    <h4 class="text-xs font-bold text-gray-400 uppercase tracking-widest flex items-center gap-2"><svg class="w-4 h-4 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z"></path></svg> Evidências Visuais</h4>
                    <div class="flex gap-2">
                        <button type="button" onclick="adicionarFoto(${id}, 'galeria')" aria-label="Adicionar foto da galeria" title="Galeria" class="w-10 h-10 bg-gray-100 text-gray-600 rounded-full hover:bg-gray-200 transition-colors flex items-center justify-center border border-gray-200"><svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z"></path></svg></button>
                        <button type="button" onpointerdown="preaquecerCameraInterna(${id})" onclick="adicionarFoto(${id}, 'camera')" aria-label="Tirar foto com a câmera" title="Câmera" class="w-10 h-10 bg-blue-600 text-white rounded-full hover:bg-blue-700 transition-colors shadow flex items-center justify-center"><svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z"></path><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 13a3 3 0 11-6 0 3 3 0 016 0z"></path></svg></button>
                    </div>
                </div>
                <div id="fotosContainer_${id}" class="grid grid-cols-2 sm:grid-cols-3 gap-4"></div>

                <div class="mt-6 flex items-center justify-between bg-gray-50 border border-gray-200 p-3 rounded-lg">
                    <span class="text-xs font-bold text-gray-500 uppercase tracking-widest flex items-center gap-1"><svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15.172 7l-6.586 6.586a2 2 0 102.828 2.828l6.414-6.586a4 4 0 00-5.656-5.656l-6.415 6.585a6 6 0 108.486 8.486L20.5 13"></path></svg> PDF Anexo (Extra)</span>
                    <label class="px-3 py-1 bg-white border border-gray-300 rounded text-xs font-bold cursor-pointer hover:bg-gray-100 shadow-sm text-gray-700">
                        Selecionar PDF
                        <input type="file" id="anexoInput_${id}" accept=".pdf" onchange="processarAnexo(${id}, this)" class="hidden">
                    </label>
                </div>
                <input type="hidden" id="anexoMediaId_${id}">
                <input type="hidden" id="anexoBase64_${id}">
                <div class="flex items-center justify-between mt-2">
                    <div id="anexoNome_${id}" class="text-xs text-blue-600 font-bold hidden"></div>
                    <button type="button" id="btnRemoverAnexo_${id}" onclick="removerAnexo(${id})" class="text-xs text-red-500 font-bold hidden hover:underline">Remover</button>
                </div>
            </div>
        </div>
    `;
    document.getElementById('listaOrdensServico').appendChild(bloco);

    if (dados?.checklist) {
        const checklistRestaurado = normalizarChecklistPersistido(dados.checklist);
        if (checklistRestaurado) gravarChecklistNoCampo(id, checklistRestaurado);
    }
    atualizarResumoChecklistOS(id);

    // v108: inicializa a cronologia externa. Documentos antigos viram automaticamente Dia 1.
    const diasExternosIniciais = Array.isArray(dados?.diasExternos) && dados.diasExternos.length
        ? dados.diasExternos
        : (dados && (dados.dt || dados.hc || dados.hi || dados.hs)
            ? [{ data: dados.dt || dataHoje, chegada: dados.hc || '', inicio: dados.hi || '', fim: dados.hs || '' }]
            : [{ data: dataHoje, chegada: '', inicio: '', fim: '' }]);
    restaurarDiasExternos(id, diasExternosIniciais);

    // v90: defesa redundante — Número de OP permanece sempre opcional.
    const campoOp = document.getElementById(`op_${id}`);
    if (campoOp) { campoOp.required = false; campoOp.removeAttribute('required'); }

    if (dados) {
        if (dados.cbServInterno && dados.hiInterno === undefined && dados.hfInterno === undefined && dados.thInterno === undefined) bloco.dataset.cronoInternaLegada = '1';
        ['cliente','equipamento','modelo','serie','tag','op','descricao','liberacaoObs','dt','hc','hi','hs','th','hiInterno','hfInterno','thInterno','dtInicio','dtFim','totalDias'].forEach(k => { if(document.getElementById(`${k}_${id}`)) document.getElementById(`${k}_${id}`).value = dados[k] || ''; });
        ['cbOrcamento','cbInstalacao','cbServInterno','cbServExterno','cbGarantia','cbContrato','cbQualificacao','cbServicoGarantia','stOk','stRes','reSim','reNao'].forEach(k => { if(document.getElementById(`${k}_${id}`)) document.getElementById(`${k}_${id}`).checked = !!dados[k]; });
        if(document.getElementById(`cbMontagemSala_${id}`)) document.getElementById(`cbMontagemSala_${id}`).checked = dados.cbMontagemSala !== undefined ? !!dados.cbMontagemSala : !!dados.cbSemGarantia;
        // Compatibilidade: documentos internos antigos usavam intervalo de datas. Mantemos esses campos
        // e aproveitamos a data inicial como data do serviço quando não houver data específica.
        if (dados.cbServInterno && !dados.dt && dados.dtInicio && document.getElementById(`dt_${id}`)) document.getElementById(`dt_${id}`).value = dados.dtInicio;
        calcH(id); calcHInterno(id); recalcularResumoDiasExternos(id);
        if (dados.anexoMediaId || (dados.anexoBase64 && dataUrlPdfSegura(dados.anexoBase64))) { const mediaEl = document.getElementById(`anexoMediaId_${id}`); const b64 = document.getElementById(`anexoBase64_${id}`); let nomeAnexo = dados.anexoNome ? String(dados.anexoNome).replace(/^Anexado:\s*/i, '').trim() : ''; if (/^Anexado$/i.test(nomeAnexo)) nomeAnexo = ''; if (dados.anexoMediaId && mediaEl) { mediaEl.value = dados.anexoMediaId; if (nomeAnexo) mediaEl.dataset.filename = nomeAnexo; } else if (b64) { b64.value = dados.anexoBase64; if (nomeAnexo) b64.dataset.filename = nomeAnexo; } definirNomeAnexo(id, nomeAnexo); document.getElementById(`btnRemoverAnexo_${id}`).classList.remove('hidden'); }
        if(dados.pecas && dados.pecas.length > 0) dados.pecas.forEach(p => { 
            const pContainer = document.getElementById(`pecasContainer_${id}`); 
            const row = document.createElement('div'); 
            row.className = "flex items-center gap-1 sm:gap-2 peca-row-item mb-2"; 
            row.innerHTML = `
                <input type="number" min="0" max="99" oninput="if(this.value.length>2)this.value=this.value.slice(0,2); this.value = Math.abs(this.value)" placeholder="Qtd" value="${escapeHTML(p.q)}" class="w-12 min-w-0 border border-gray-300 px-1 py-2 rounded-lg text-xs sm:text-sm q bg-gray-50 outline-none focus:ring-1 focus:ring-blue-500 text-center font-bold">
                <input type="text" list="dbNomesPecas" onchange="autoPreencherPeca(this, 'nome')" placeholder="Nome da Peça" value="${escapeHTML(p.n)}" class="flex-1 min-w-0 border border-gray-300 px-2 py-2 rounded-lg text-xs sm:text-sm n bg-gray-50 outline-none focus:ring-1 focus:ring-blue-500">
                <input type="text" list="dbCodigosPecas" onchange="autoPreencherPeca(this, 'codigo')" maxlength="25" placeholder="Código" value="${escapeHTML(p.c)}" class="w-28 min-w-0 border border-gray-300 px-2 py-2 rounded-lg text-xs sm:text-sm c bg-gray-50 outline-none focus:ring-1 focus:ring-blue-500 font-mono text-center">
                <button type="button" onclick="removerPecaRow(this)" class="w-9 h-9 flex-none inline-flex items-center justify-center rounded-lg border border-red-200 bg-red-50 text-red-600 hover:bg-red-100 hover:text-red-700 transition-colors" title="Remover esta peça" aria-label="Remover esta peça">
                    <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"></path></svg>
                </button>
            `; 
            pContainer.appendChild(row); 
        }); else { addPecaRow(id); addPecaRow(id); }
        if(dados.fotos && dados.fotos.length > 0) dados.fotos.forEach(f => renderFotoItem(id, f.mediaId ? { mediaId: f.mediaId } : f.b64, f.desc));
    } else { addPecaRow(id); addPecaRow(id); }
    atualizarResumoChecklistOS(id);
    atualizarVisibilidadeCamposPorBloco();
}

function addPecaRow(id) {
    const container = document.getElementById(`pecasContainer_${id}`); const row = document.createElement('div'); 
    row.className = "flex items-center gap-1 sm:gap-2 peca-row-item mb-2";
    row.innerHTML = `
        <input type="number" min="0" max="99" oninput="if(this.value.length>2)this.value=this.value.slice(0,2); this.value = Math.abs(this.value)" placeholder="Qtd" class="w-12 min-w-0 border border-gray-300 px-1 py-2 rounded-lg text-xs sm:text-sm q bg-gray-50 outline-none focus:ring-1 focus:ring-blue-500 text-center font-bold">
        <input type="text" list="dbNomesPecas" onchange="autoPreencherPeca(this, 'nome')" placeholder="Nome da Peça" class="flex-1 min-w-0 border border-gray-300 px-2 py-2 rounded-lg text-xs sm:text-sm n bg-gray-50 outline-none focus:ring-1 focus:ring-blue-500">
        <input type="text" list="dbCodigosPecas" onchange="autoPreencherPeca(this, 'codigo')" maxlength="25" placeholder="Código" class="w-28 min-w-0 border border-gray-300 px-2 py-2 rounded-lg text-xs sm:text-sm c bg-gray-50 outline-none focus:ring-1 focus:ring-blue-500 font-mono text-center">
        <button type="button" onclick="removerPecaRow(this)" class="w-9 h-9 flex-none inline-flex items-center justify-center rounded-lg border border-red-200 bg-red-50 text-red-600 hover:bg-red-100 hover:text-red-700 transition-colors" title="Remover esta peça" aria-label="Remover esta peça">
            <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"></path></svg>
        </button>
    `; 
    container.appendChild(row);
}

function removerPecaRow(botao) {
    const row = botao?.closest('.peca-row-item');
    if (!row) return;
    const nome = row.querySelector('.n')?.value?.trim() || '';
    const codigo = row.querySelector('.c')?.value?.trim() || '';
    const qtd = row.querySelector('.q')?.value?.trim() || '';
    const preenchida = Boolean(nome || codigo || qtd);
    if (preenchida) {
        const identificacao = nome || codigo || 'esta peça';
        if (!confirm(`Remover "${identificacao}" deste relatório?`)) return;
    }
    row.remove();
    marcarFormularioAlterado();
    autoSalvarRascunho();
    mostrarToast('Peça removida do relatório.');
}

function formatarCampoHora(el) {
    if (!el) return;
    let v = String(el.value || '').replace(/\D/g, '').slice(0, 4);
    if (v.length >= 3) v = v.slice(0, 2) + ':' + v.slice(2);
    el.value = v;
}

function calcularIntervaloHoras(inicio, fim) {
    if (!horaValida(inicio) || !horaValida(fim)) return '';
    const [ih, im] = inicio.split(':').map(Number); const [fh, fm] = fim.split(':').map(Number);
    let total = (fh * 60 + fm) - (ih * 60 + im);
    if (total < 0) total += 1440;
    return `${String(Math.floor(total / 60)).padStart(2,'0')}:${String(total % 60).padStart(2,'0')}`;
}

function prepararPickerHoraNativo() {
    // Alguns Androids posicionam o diálogo nativo pela largura rolável do documento.
    // Mantém o seletor nativo, mas garante que a página esteja alinhada à esquerda antes de abri-lo.
    try {
        const top = window.scrollY || document.documentElement.scrollTop || document.body.scrollTop || 0;
        if (document.scrollingElement) document.scrollingElement.scrollLeft = 0;
        document.documentElement.scrollLeft = 0;
        document.body.scrollLeft = 0;
        window.scrollTo(0, top);
    } catch (_) {}
}

function minutosIntervaloHoras(inicio, fim) {
    if (!horaValida(inicio) || !horaValida(fim)) return 0;
    const [ih, im] = inicio.split(':').map(Number);
    const [fh, fm] = fim.split(':').map(Number);
    let total = (fh * 60 + fm) - (ih * 60 + im);
    if (total < 0) total += 1440;
    return total;
}

function formatarDuracaoMinutos(minutos) {
    const total = Math.max(0, Number(minutos) || 0);
    return `${String(Math.floor(total / 60)).padStart(2,'0')}:${String(total % 60).padStart(2,'0')}`;
}

function obterDiasExternosDoBloco(id) {
    const lista = document.getElementById(`diasExternosLista_${id}`);
    if (!lista) return [];
    return [...lista.querySelectorAll('.dia-externo-row')].map(row => {
        const data = row.querySelector('.dia-ext-data')?.value || '';
        const chegada = row.querySelector('.dia-ext-chegada')?.value || '';
        const inicio = row.querySelector('.dia-ext-inicio')?.value || '';
        const fim = row.querySelector('.dia-ext-fim')?.value || '';
        return { data, chegada, inicio, fim, total: calcularIntervaloHoras(chegada, fim) };
    }).filter(d => d.data || d.chegada || d.inicio || d.fim);
}

function adicionarDiaExterno(id, dadosDia = null) {
    const lista = document.getElementById(`diasExternosLista_${id}`);
    if (!lista) return;
    const row = document.createElement('div');
    row.className = 'dia-externo-row rounded-xl border border-gray-200 bg-gray-50/50 p-3';
    let dataPadrao = dataLocalISO();
    if (!dadosDia && lista.lastElementChild) {
        const ultimaData = lista.lastElementChild.querySelector('.dia-ext-data')?.value || '';
        if (dataISOValida(ultimaData)) {
            const [ano, mes, dia] = ultimaData.split('-').map(Number);
            const seguinte = new Date(Date.UTC(ano, mes - 1, dia + 1));
            dataPadrao = seguinte.toISOString().slice(0,10);
        }
    }
    const data = dadosDia?.data || dataPadrao;
    const chegada = dadosDia?.chegada || '';
    const inicio = dadosDia?.inicio || '';
    const fim = dadosDia?.fim || '';
    row.innerHTML = `
        <div class="flex items-center justify-between gap-2 mb-2">
            <span class="dia-externo-titulo text-[11px] font-black text-gray-600 uppercase tracking-wider">Dia ${lista.children.length + 1}</span>
            <button type="button" onclick="removerDiaExterno(${id}, this)" class="dia-externo-remover w-8 h-8 rounded-lg border border-red-200 bg-red-50 text-red-600 hover:bg-red-100 inline-flex items-center justify-center" title="Remover este dia" aria-label="Remover este dia">
                <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"></path></svg>
            </button>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2">
            <div><label class="block text-[10px] font-bold text-gray-500 uppercase mb-1">Data</label><input type="date" class="dia-ext-data w-full border border-gray-200 bg-white p-2 rounded-lg text-sm font-mono" value="${escapeHTML(data)}" onchange="recalcularResumoDiasExternos(${id})"></div>
            <div><label class="block text-[10px] font-bold text-gray-500 uppercase mb-1">Chegada ao cliente</label><input type="time" class="dia-ext-chegada native-time-safe w-full border border-gray-200 bg-white p-2 rounded-lg text-sm font-mono" value="${escapeHTML(chegada)}" onchange="recalcularResumoDiasExternos(${id})"></div>
            <div><label class="block text-[10px] font-bold text-gray-500 uppercase mb-1">Início do trabalho</label><input type="time" class="dia-ext-inicio native-time-safe w-full border border-gray-200 bg-white p-2 rounded-lg text-sm font-mono" value="${escapeHTML(inicio)}" onchange="recalcularResumoDiasExternos(${id})"></div>
            <div><label class="block text-[10px] font-bold text-gray-500 uppercase mb-1">Finalização</label><input type="time" class="dia-ext-fim native-time-safe w-full border border-gray-200 bg-white p-2 rounded-lg text-sm font-mono" value="${escapeHTML(fim)}" onchange="recalcularResumoDiasExternos(${id})"></div>
        </div>`;
    lista.appendChild(row);
    renumerarDiasExternos(id);
    recalcularResumoDiasExternos(id);
    if (!restaurandoDocumento) marcarFormularioAlterado();
}

function removerDiaExterno(id, botao) {
    const lista = document.getElementById(`diasExternosLista_${id}`);
    const row = botao?.closest('.dia-externo-row');
    if (!lista || !row) return;
    if (lista.children.length <= 1) {
        row.querySelectorAll('input').forEach(input => input.value = input.type === 'date' ? dataLocalISO() : '');
    } else {
        row.remove();
    }
    renumerarDiasExternos(id);
    recalcularResumoDiasExternos(id);
    if (!restaurandoDocumento) marcarFormularioAlterado();
}

function renumerarDiasExternos(id) {
    const lista = document.getElementById(`diasExternosLista_${id}`);
    if (!lista) return;
    [...lista.querySelectorAll('.dia-externo-row')].forEach((row, idx) => {
        const titulo = row.querySelector('.dia-externo-titulo');
        if (titulo) titulo.textContent = `Dia ${idx + 1}`;
    });
}

function restaurarDiasExternos(id, dias) {
    const lista = document.getElementById(`diasExternosLista_${id}`);
    if (!lista) return;
    lista.innerHTML = '';
    const validos = Array.isArray(dias) && dias.length ? dias : [{ data: dataLocalISO(), chegada:'', inicio:'', fim:'' }];
    validos.forEach(d => adicionarDiaExterno(id, d));
    recalcularResumoDiasExternos(id);
}

function recalcularResumoDiasExternos(id) {
    const dias = obterDiasExternosDoBloco(id);
    const datasUnicas = new Set(dias.map(d => d.data).filter(Boolean));
    const minutosTotais = dias.reduce((soma, d) => soma + minutosIntervaloHoras(d.chegada, d.fim), 0);
    const totalDias = document.getElementById(`totalDiasExternos_${id}`);
    const totalHoras = document.getElementById(`totalHorasExternas_${id}`);
    const qtdDias = datasUnicas.size || (dias.length ? 1 : 0);
    if (totalDias) totalDias.textContent = `${qtdDias} ${qtdDias === 1 ? 'dia' : 'dias'}`;
    if (totalHoras) totalHoras.textContent = formatarDuracaoMinutos(minutosTotais);

    // Espelha o primeiro dia nos campos legados para Histórico/backup/compatibilidade.
    const primeiro = dias[0] || {};
    const mapa = { dt: primeiro.data || '', hc: primeiro.chegada || '', hi: primeiro.inicio || '', hs: primeiro.fim || '', th: primeiro.total || '' };
    Object.entries(mapa).forEach(([campo, valor]) => {
        const el = document.getElementById(`${campo}_${id}`);
        if (el) el.value = valor;
    });
    return { dias, qtdDias, minutosTotais, totalHoras: formatarDuracaoMinutos(minutosTotais) };
}

function calcH(id) {
    const hc = document.getElementById(`hc_${id}`)?.value || '';
    const hs = document.getElementById(`hs_${id}`)?.value || '';
    const elTh = document.getElementById(`th_${id}`);
    if (elTh) elTh.value = calcularIntervaloHoras(hc, hs);
}

function calcHInterno(id) {
    const inicio = document.getElementById(`hiInterno_${id}`)?.value || '';
    const fim = document.getElementById(`hfInterno_${id}`)?.value || '';
    const total = document.getElementById(`thInterno_${id}`);
    if (total) total.value = calcularIntervaloHoras(inicio, fim);
}
function calcDias(id) {
    let diffDays = Math.round((new Date(document.getElementById(`dtFim_${id}`).value) - new Date(document.getElementById(`dtInicio_${id}`).value)) / (1000 * 60 * 60 * 24)) + 1;
    document.getElementById(`totalDias_${id}`).value = `${isNaN(diffDays) || diffDays < 1 ? 1 : diffDays} dia(s)`;
}
let ultimaMensagemValidacaoObrigatoria = '';

function validarCamposObrigatorios() {
    const pendencias = [];
    document.querySelectorAll('.ring-2.ring-red-500').forEach(el => el.classList.remove('ring-2', 'ring-red-500'));
    const blocos = [...document.querySelectorAll('.os-bloco')];
    if (blocos.length === 0) {
        ultimaMensagemValidacaoObrigatoria = 'Nenhuma O.S. foi encontrada no documento.';
        mostrarToast(ultimaMensagemValidacaoObrigatoria, true);
        return false;
    }

    const adicionarPendencia = (elemento, rotulo, itemVisual = null) => {
        if (!elemento) return;
        elemento.classList.add('ring-2', 'ring-red-500');
        if (itemVisual && itemVisual !== elemento) itemVisual.classList.add('ring-2', 'ring-red-500');
        pendencias.push({ elemento, rotulo });
    };

    blocos.forEach((b, indiceBloco) => {
        const id = b.getAttribute('data-id');
        const cCliente = document.getElementById(`cliente_${id}`);
        const cOsNum = document.getElementById(`osNum_${id}`);
        const numeroOs = cOsNum?.value?.trim();
        const nomeBloco = numeroOs ? `O.S. #${numeroOs}` : `O.S. ${indiceBloco + 1}`;
        if (!cCliente?.value?.trim()) adicionarPendencia(cCliente, `Cliente/Empresa da ${nomeBloco}`);
        if (!numeroOs) adicionarPendencia(cOsNum, `Número da O.S. ${indiceBloco + 1}`);
        [...b.querySelectorAll('.foto-desc')].forEach((el, indiceFoto) => {
            if (!el.value.trim()) adicionarPendencia(el, `Descrição da foto ${indiceFoto + 1} da ${nomeBloco}`, el.closest('.foto-item'));
        });
    });

    if (pendencias.length === 0) { ultimaMensagemValidacaoObrigatoria = ''; return true; }

    const primeira = pendencias[0];
    ultimaMensagemValidacaoObrigatoria = `Falta preencher: ${primeira.rotulo}${pendencias.length > 1 ? ` (+${pendencias.length - 1} campo${pendencias.length - 1 === 1 ? '' : 's'})` : ''}.`;
    try {
        primeira.elemento.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
        setTimeout(() => { try { primeira.elemento.focus({ preventScroll: true }); } catch (_) { try { primeira.elemento.focus(); } catch (_) {} } }, 350);
    } catch (_) {}
    mostrarToast(ultimaMensagemValidacaoObrigatoria, true);
    try {
        if (typeof localforage !== 'undefined') void localforage.setItem('diagnostico_ultima_validacao_v88', {
            data: new Date().toISOString(),
            total: pendencias.length,
            campos: pendencias.map(p => p.rotulo).slice(0, 50)
        }).catch(() => {});
    } catch (_) {}
    return false;
}

async function salvarDocumento(silencioso = false) {
    const completarCriticos = typeof completarDadosCriticosDocumento === 'function' ? completarDadosCriticosDocumento : async (doc) => doc;
    const criticosIguais = typeof dadosCriticosIguais === 'function' ? dadosCriticosIguais : () => true;
    const salvarCriticos = typeof salvarSnapshotCriticoDocumento === 'function' ? salvarSnapshotCriticoDocumento : async () => true;
    const registrarPendenciaFn = typeof registrarPendenciaSalvamento === 'function' ? registrarPendenciaSalvamento : async () => null;
    const resolverPendenciasFn = typeof resolverPendenciasSalvamento === 'function' ? resolverPendenciasSalvamento : async () => false;
    const chaveCriticaFn = typeof chaveDadosCriticosDocumento === 'function' ? chaveDadosCriticosDocumento : () => null;
    const imagemSeguraFn = typeof dataUrlImagemSegura === 'function'
        ? dataUrlImagemSegura
        : (v) => typeof v === 'string' && /^data:image\//i.test(v);
    const btnSalvar = document.getElementById('btnSalvarOs');
    if (!silencioso && btnSalvar && btnSalvar.disabled) return false;
    cancelarAutoSavePendente();
    if (!silencioso && btnSalvar) btnSalvar.disabled = true;

    if (!silencioso) {
        if (typeof localforage === 'undefined') {
            const ref = typeof identificarOSAtualParaPendencia === 'function' ? identificarOSAtualParaPendencia() : { documentoId: String(documentoAtualId || '') };
            await registrarPendenciaFn({ ...ref, tipo:'salvamento_oficial', motivo:'Armazenamento local indisponível no momento do salvamento.' });
            mostrarToast('Armazenamento local indisponível. A ocorrência foi registrada no Diagnóstico.', true); if (btnSalvar) btnSalvar.disabled = false; return false;
        }
        const rascunhoProtegido = await protegerRascunhoAtualAntesDeValidar();
        if (!rascunhoProtegido) {
            const ref = typeof identificarOSAtualParaPendencia === 'function' ? identificarOSAtualParaPendencia() : { documentoId: String(documentoAtualId || '') };
            await registrarPendenciaFn({ ...ref, tipo:'salvamento_oficial', motivo:'Não foi possível proteger o rascunho antes do salvamento oficial.' });
            mostrarToast('Não foi possível confirmar o salvamento agora. A ocorrência foi registrada no Diagnóstico.', true); if (btnSalvar) btnSalvar.disabled = false; return false;
        }
    }

    salvamentoManualEmAndamento = true;
    if (!silencioso && !validarCamposObrigatorios()) { salvamentoManualEmAndamento = false; if (btnSalvar) btnSalvar.disabled = false; return false; }
    if (typeof localforage === 'undefined') { if(!silencioso) mostrarToast('Armazenamento local indisponível.', true); if (btnSalvar) btnSalvar.disabled = false; salvamentoManualEmAndamento = false; return false; }
    const revisaoInicio = Number(revisaoFormulario || 0);
    let dados = null; let documentoAnterior = null; let historicoAnterior = null; let snapshotCriticoAnterior = null;
    let salvamentoConfirmado = false;
    let protecaoCriticaPendente = false;
    try {
        await aguardarAssinaturas();
        await aprenderPecasDaOS();
        dados = recolherDadosDoFormulario();
        const integridadeMidias = await verificarIntegridadeMidiasDocumento(dados, { contexto:'salvamento_oficial', registrar:true });
        ultimoResultadoIntegridadeMidias = integridadeMidias; ultimaVerificacaoMidiasTs = Date.now(); atualizarIndicadorIntegridadeMidias(integridadeMidias);
        if (!integridadeMidias.ok) throw new Error(`Salvamento oficial cancelado: ${integridadeMidias.faltantes[0] || 'há mídia ausente'}. O rascunho foi preservado.`);
        documentoAnterior = await localforage.getItem(`os_doc_${dados.id}`);
        const documentoAnteriorCompleto = documentoAnterior ? await completarCriticos(documentoAnterior) : null;
        const chaveCritica = chaveCriticaFn(dados.id);
        snapshotCriticoAnterior = chaveCritica ? await localforage.getItem(chaveCritica) : null;

        // Se a tela perdeu visualmente um campo crítico durante a restauração, não apaga
        // silenciosamente o valor oficial anterior. A limpeza só vale quando foi ação explícita.
        if (!dados.totalKm && documentoAnteriorCompleto?.totalKm && !(typeof kmTotalAlteradoPeloUsuario !== 'undefined' && kmTotalAlteradoPeloUsuario)) dados.totalKm = documentoAnteriorCompleto.totalKm;
        if (!imagemSeguraFn(dados.assinaturaTecnico) && imagemSeguraFn(documentoAnteriorCompleto?.assinaturaTecnico) && !(typeof assinaturaTecnicoAlteradaPeloUsuario !== 'undefined' && assinaturaTecnicoAlteradaPeloUsuario)) {
            dados.assinaturaTecnico = documentoAnteriorCompleto.assinaturaTecnico;
        }
        if (!imagemSeguraFn(dados.assinaturaCliente) && imagemSeguraFn(documentoAnteriorCompleto?.assinaturaCliente) && !(typeof assinaturaClienteAlteradaPeloUsuario !== 'undefined' && assinaturaClienteAlteradaPeloUsuario)) {
            dados.assinaturaCliente = documentoAnteriorCompleto.assinaturaCliente;
        }

        historicoAnterior = await obterHistoricoSalvo();
        await aplicarIntegridadeDocumento(dados, documentoAnteriorCompleto?.integridade || null);
        await localforage.setItem(`os_doc_${dados.id}`, dados);

        const documentoConfirmado = await localforage.getItem(`os_doc_${dados.id}`);
        if (!documentoConfirmado || String(documentoConfirmado.id || '') !== String(dados.id) || !Array.isArray(documentoConfirmado.ordens) || documentoConfirmado.ordens.length !== dados.ordens.length) {
            throw new Error('A verificação do documento salvo falhou.');
        }
        if (!criticosIguais(dados, documentoConfirmado)) {
            throw new Error('A O.S. foi gravada, mas KM/assinaturas não passaram na confirmação. O salvamento foi revertido.');
        }
        // v118: a cópia redundante é proteção extra. Se ela falhar, o documento principal
        // confirmado continua válido e o trabalho de campo não é bloqueado.
        try {
            await salvarCriticos(documentoConfirmado);
        } catch (erroCritico) {
            protecaoCriticaPendente = true;
            console.warn('O.S. principal confirmada, mas a proteção redundante de KM/assinaturas ficou pendente:', erroCritico);
            registrarErroApp('snapshotCriticoPendente', erroCritico);
            const ref = typeof identificarOSAtualParaPendencia === 'function' ? identificarOSAtualParaPendencia() : { documentoId: String(dados.id || '') };
            await registrarPendenciaFn({ ...ref, documentoId:String(dados.id || ref.documentoId || ''), tipo:'protecao_extra', motivo:erroCritico?.message || 'Cópia redundante de KM/assinaturas pendente.' });
        }

        const historicoMeta = [...historicoAnterior]; const meta = gerarMetadadosResumo(dados);
        const index = historicoMeta.findIndex(d => d.id === dados.id); if(index >= 0) historicoMeta[index] = meta; else historicoMeta.unshift(meta);
        if(!await gravarHistoricoSalvo(historicoMeta)) throw new Error('Falha ao atualizar índice do histórico.');
        const historicoConfirmado = await localforage.getItem('historico_os');
        if (!Array.isArray(historicoConfirmado) || !historicoConfirmado.some(item => String(item?.id || '') === String(dados.id))) {
            throw new Error('A O.S. foi gravada, mas não pôde ser confirmada no índice do Histórico.');
        }

        salvamentoConfirmado = true;
        // Remove apenas o rascunho correspondente ao snapshot confirmado. Se houver edição concorrente,
        // ela será detectada pela revisão e protegida novamente logo abaixo.
        try { await removerRascunhoPersistente(dados.id); }
        catch (e) { console.warn('O.S. salva, mas o rascunho antigo não pôde ser removido:', e); registrarErroApp('removerRascunhoAposSalvar', e); }

        const houveEdicaoDuranteSalvamento = Number(revisaoFormulario || 0) !== revisaoInicio;
        if (houveEdicaoDuranteSalvamento) {
            formularioSujo = true;
            try { await salvarRascunhoPersistente(recolherDadosDoFormulario(), true); }
            catch (e) { console.error('Falha ao reproteger edição feita durante o salvamento:', e); registrarErroApp('reprotegerEdicaoDuranteSalvar', e); }
            atualizarIndicadorRascunho('O.S. salva; alterações posteriores protegidas em rascunho', 'rascunho');
            const ref = typeof identificarOSAtualParaPendencia === 'function' ? identificarOSAtualParaPendencia() : { documentoId: String(dados?.id || documentoAtualId || '') };
            await registrarPendenciaFn({ ...ref, documentoId:String(dados?.id || ref.documentoId || ''), tipo:'alteracoes_pos_salvamento', motivo:'Houve edição durante o salvamento; as alterações mais recentes ficaram apenas no rascunho.' });
            if(!silencioso) mostrarToast('A O.S. foi salva, mas há alterações posteriores em rascunho. A pendência ficou registrada no Diagnóstico.', true);
            return false;
        }

        formularioSujo = false;
        if (typeof kmTotalAlteradoPeloUsuario !== 'undefined') kmTotalAlteradoPeloUsuario = false;
        if (typeof assinaturaTecnicoAlteradaPeloUsuario !== 'undefined') assinaturaTecnicoAlteradaPeloUsuario = false;
        if (typeof assinaturaClienteAlteradaPeloUsuario !== 'undefined') assinaturaClienteAlteradaPeloUsuario = false;
        await resolverPendenciasFn(String(dados.id || ''), ['salvamento_oficial','alteracoes_pos_salvamento']);
        if (!protecaoCriticaPendente) await resolverPendenciasFn(String(dados.id || ''), ['protecao_extra']);
        atualizarIndicadorRascunho(protecaoCriticaPendente
            ? 'O.S. salva no Histórico — proteção extra pendente'
            : `O.S. salva no Histórico: ${new Date().toLocaleTimeString('pt-BR')}`, 'historico');
        if(!silencioso) {
            if (protecaoCriticaPendente) mostrarToast('O.S. salva no Histórico. A cópia extra de KM/assinaturas ficou pendente e será tentada novamente.', true);
            else mostrarToast('O.S. salva e confirmada no Histórico!');
        }
        if (protecaoCriticaPendente) {
            setTimeout(() => {
                try {
                    void salvarCriticos(dados)
                        .then(() => resolverPendenciasFn(String(dados.id || ''), ['protecao_extra']))
                        .catch(e => registrarErroApp('retrySnapshotCritico', e));
                } catch (_) {}
            }, 1200);
        }
        void solicitarPersistenciaArmazenamento();
        void atualizarProtecaoArmazenamentoConhecido({ dadosEsperados:true, historicoCount:historicoMeta.length });

        try { await limparMidiasRemovidasDoDocumento(documentoAnterior, dados); }
        catch (e) { console.warn('Salvamento concluído, mas a limpeza de mídia foi adiada:', e); registrarErroApp('limpezaAposSalvar', e); }
        try { if(!silencioso) await carregarHistorico(); }
        catch (e) { console.warn('O.S. salva, mas a atualização visual do Histórico falhou:', e); registrarErroApp('atualizarHistoricoAposSalvar', e); }
        agendarLimpezaMidiasOrfas(1200);
        return true;
    } catch(e) {
        console.error('Erro ao salvar documento:', e); registrarErroApp('salvarDocumento', e);
        if (!salvamentoConfirmado && dados && historicoAnterior) {
            try {
                if (documentoAnterior === null || documentoAnterior === undefined) await localforage.removeItem(`os_doc_${dados.id}`); else await localforage.setItem(`os_doc_${dados.id}`, documentoAnterior);
                const chaveCriticaRollback = chaveCriticaFn(dados.id);
                if (chaveCriticaRollback) {
                    if (snapshotCriticoAnterior === null || snapshotCriticoAnterior === undefined) await localforage.removeItem(chaveCriticaRollback);
                    else await localforage.setItem(chaveCriticaRollback, snapshotCriticoAnterior);
                }
                await localforage.setItem('historico_os', historicoAnterior);
            } catch (rollbackErr) { console.error('Falha no rollback do salvamento:', rollbackErr); registrarErroApp('rollbackSalvarDocumento', rollbackErr); }
        }
        try {
            const ref = typeof identificarOSAtualParaPendencia === 'function' ? identificarOSAtualParaPendencia() : { documentoId: String(dados?.id || documentoAtualId || '') };
            await registrarPendenciaFn({ ...ref, documentoId:String(dados?.id || ref.documentoId || documentoAtualId || ''), tipo:'salvamento_oficial', motivo:e?.message || 'Falha ao confirmar O.S. no Histórico.' });
        } catch (_) {}
        if(!silencioso) {
            atualizarIndicadorRascunho('Rascunho preservado; O.S. não confirmada no Histórico', 'rascunho');
            mostrarToast(`Não foi possível confirmar a O.S. no Histórico. O rascunho foi preservado. ${e?.message || ''}`.trim(), true);
        }
        return false;
    } finally {
        salvamentoManualEmAndamento = false;
        if (!silencioso && btnSalvar) btnSalvar.disabled = false;
    }
}

function atualizarContadorHistoricoVisivel() {
    const contador = document.getElementById('historicoContador');
    if (!contador) return;
    const itens = [...document.querySelectorAll('.historico-item')];
    const visiveis = itens.filter(item => item.style.display !== 'none').length;
    const total = itens.length;
    contador.textContent = visiveis === total ? `Total: ${total}` : `${visiveis} de ${total}`;
}

function normalizarFiltroHistorico(v) { return String(v || '').trim().toLocaleLowerCase('pt-BR'); }

function filtrarHistorico() {
    const termo = normalizarFiltroHistorico(document.getElementById('buscaHistorico')?.value);
    const tecnico = normalizarFiltroHistorico(document.getElementById('histFiltroTecnico')?.value);
    const cliente = normalizarFiltroHistorico(document.getElementById('histFiltroCliente')?.value);
    const equipamento = normalizarFiltroHistorico(document.getElementById('histFiltroEquipamento')?.value);
    const serie = normalizarFiltroHistorico(document.getElementById('histFiltroSerie')?.value);
    const op = normalizarFiltroHistorico(document.getElementById('histFiltroOp')?.value);
    const osNum = normalizarFiltroHistorico(document.getElementById('histFiltroOs')?.value);
    const dataInicio = String(document.getElementById('histFiltroDataInicio')?.value || '');
    const dataFim = String(document.getElementById('histFiltroDataFim')?.value || '');

    document.querySelectorAll('.historico-item').forEach(item => {
        const texto = normalizarFiltroHistorico(`${item.innerText} ${item.dataset.pesquisa || ''}`);
        const datas = String(item.dataset.datas || '').split(',').filter(Boolean);
        const bateData = (!dataInicio && !dataFim) || datas.some(d => (!dataInicio || d >= dataInicio) && (!dataFim || d <= dataFim));
        const ok = (!termo || texto.includes(termo))
            && (!tecnico || normalizarFiltroHistorico(item.dataset.tecnico).includes(tecnico))
            && (!cliente || normalizarFiltroHistorico(item.dataset.cliente).includes(cliente))
            && (!equipamento || normalizarFiltroHistorico(item.dataset.equipamento).includes(equipamento))
            && (!serie || normalizarFiltroHistorico(item.dataset.serie).includes(serie))
            && (!op || normalizarFiltroHistorico(item.dataset.op).includes(op))
            && (!osNum || normalizarFiltroHistorico(item.dataset.os).includes(osNum))
            && bateData;
        item.style.display = ok ? '' : 'none';
    });

    // Rascunhos continuam respondendo à busca rápida; filtros avançados são das O.S. salvas.
    document.querySelectorAll('.rascunho-item').forEach(item => {
        item.style.display = (!termo || normalizarFiltroHistorico(item.innerText).includes(termo)) ? '' : 'none';
    });
    atualizarContadorHistoricoVisivel();
    atualizarContadorRascunhosVisivel();
}

function limparFiltrosHistorico() {
    ['buscaHistorico','histFiltroTecnico','histFiltroCliente','histFiltroEquipamento','histFiltroSerie','histFiltroOp','histFiltroOs','histFiltroDataInicio','histFiltroDataFim'].forEach(id => {
        const el = document.getElementById(id); if (el) el.value = '';
    });
    filtrarHistorico();
}

function atualizarContadorRascunhosVisivel() {
    const contador = document.getElementById('rascunhosContador');
    if (!contador) return;
    const itens = [...document.querySelectorAll('.rascunho-item')];
    const visiveis = itens.filter(item => item.style.display !== 'none').length;
    const total = itens.length;
    contador.textContent = visiveis === total ? `Total: ${total}` : `${visiveis} de ${total}`;
}

function ordenarHistoricoParaTela(lista) {
    const modo = document.getElementById('ordenacaoHistorico')?.value || 'recentes';
    const copia = [...lista];
    if (modo === 'cliente') {
        copia.sort((a, b) => String(a.clienteEmpresa || a.nomeClienteFinal || '').localeCompare(String(b.clienteEmpresa || b.nomeClienteFinal || ''), 'pt-BR', { sensitivity: 'base' }));
        return copia;
    }
    const obterData = item => {
        const valor = new Date(item?.dataAtualizacao || 0).getTime();
        return Number.isFinite(valor) ? valor : 0;
    };
    copia.sort((a, b) => modo === 'antigas' ? obterData(a) - obterData(b) : obterData(b) - obterData(a));
    return copia;
}

function resumirRascunhoParaHistorico(draft, idsSalvos = new Set()) {
    const ordens = Array.isArray(draft?.ordens) ? draft.ordens : [];
    const primeira = ordens[0] || {};
    const cliente = String(primeira.cliente || draft?.nomeClienteFinal || '').trim() || 'Cliente não informado';
    const osNum = String(primeira.osNum || '').trim() || 'Sem número';
    const equipamento = String(primeira.equipamento || '').trim() || 'Equipamento não informado';
    const totalFotos = ordens.reduce((soma, ordem) => soma + (Array.isArray(ordem?.fotos) ? ordem.fotos.length : 0), 0);
    const existeNoHistorico = idsSalvos.has(String(draft?.id || ''));
    return { cliente, osNum, equipamento, totalFotos, totalOrdens: ordens.length, existeNoHistorico };
}

async function carregarRascunhosHistorico(idsSalvos = null) {
    const list = document.getElementById('rascunhosList');
    const contador = document.getElementById('rascunhosContador');
    if (!list) return;
    try {
        const drafts = await listarRascunhosPersistentes();
        const ids = idsSalvos instanceof Set ? idsSalvos : new Set((await obterHistoricoSalvo()).map(x => String(x?.id || '')));
        const validos = drafts.filter(d => d && idLocalSeguro(String(d.id || '')) && Array.isArray(d.ordens) && d.ordens.length > 0);
        if (contador) contador.textContent = `Total: ${validos.length}`;
        if (!validos.length) {
            list.innerHTML = '<div class="draft-empty">Nenhum rascunho pendente.</div>';
            return;
        }
        list.innerHTML = validos.map(draft => {
            const resumo = resumirRascunhoParaHistorico(draft, ids);
            const quando = draft.dataAtualizacao ? new Date(draft.dataAtualizacao).toLocaleString('pt-BR') : 'Data não disponível';
            const badge = resumo.existeNoHistorico ? 'Alterações não salvas' : 'O.S. nova';
            return `
            <div class="rascunho-item draft-card">
                <div class="draft-card-top">
                    <div class="draft-icon" aria-hidden="true">
                        <svg fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 20h9M16.5 3.5a2.121 2.121 0 013 3L7 19l-4 1 1-4L16.5 3.5z"></path></svg>
                    </div>
                    <div class="draft-content">
                        <div class="flex flex-wrap items-center gap-2">
                            <div class="draft-title">${escapeHTML(resumo.cliente)}</div>
                            <span class="draft-badge">${escapeHTML(badge)}</span>
                        </div>
                        <div class="draft-meta">
                            <span>OS #${escapeHTML(resumo.osNum)}</span>
                            <span>${escapeHTML(resumo.equipamento)}</span>
                            <span>${resumo.totalOrdens} folha${resumo.totalOrdens === 1 ? '' : 's'}</span>
                            <span>${resumo.totalFotos} foto${resumo.totalFotos === 1 ? '' : 's'}</span>
                        </div>
                        <div class="draft-date">Última alteração: ${escapeHTML(quando)}</div>
                    </div>
                </div>
                <div class="draft-actions">
                    <button type="button" onclick="excluirRascunhoHistorico('${draft.id}')" class="draft-delete-btn" title="Excluir este rascunho" aria-label="Excluir rascunho">
                        <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"></path></svg>
                    </button>
                    <button type="button" onclick="abrirRascunhoHistorico('${draft.id}')" class="draft-open-btn">
                        Abrir Rascunho
                        <svg fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7"></path></svg>
                    </button>
                </div>
            </div>`;
        }).join('');
        filtrarHistorico();
    } catch (e) {
        console.error('Falha ao listar rascunhos no Histórico:', e);
        registrarErroApp('carregarRascunhosHistorico', e);
        list.innerHTML = '<div class="draft-empty" style="color:#b91c1c;border-color:#fecaca">Não foi possível listar os rascunhos. Nenhum rascunho foi apagado.</div>';
    }
}

async function abrirRascunhoHistorico(id) {
    const alvoId = String(id || '');
    if (!idLocalSeguro(alvoId) || typeof localforage === 'undefined') { mostrarToast('Rascunho inválido.', true); return; }
    try {
        if (alvoId === String(documentoAtualId) && formularioSujo) {
            const protegido = await autoSalvarRascunho(true);
            if (!protegido) { mostrarToast('Não foi possível proteger as alterações atuais.', true); return; }
        } else if (!await confirmarSaidaComAlteracoes(alvoId)) return;

        const draft = await obterRascunhoDocumento(alvoId);
        if (!draft || !Array.isArray(draft.ordens) || !draft.ordens.length) {
            mostrarToast('Este rascunho não está mais disponível.', true);
            await carregarRascunhosHistorico();
            return;
        }
        await restaurarDadosParaFormulario(draft);
        mostrarToast('Rascunho recuperado. Continue o preenchimento normalmente.');
    } catch (e) {
        console.error('Falha ao abrir rascunho:', e);
        registrarErroApp('abrirRascunhoHistorico', e);
        mostrarToast('Não foi possível abrir o rascunho.', true);
    }
}

async function excluirRascunhoHistorico(id) {
    const alvoId = String(id || '');
    if (!idLocalSeguro(alvoId) || typeof localforage === 'undefined') return;
    if (alvoId === String(documentoAtualId) && formularioSujo) {
        mostrarToast('Este rascunho pertence à O.S. que está aberta com alterações. Inicie outra O.S. ou salve antes de excluí-lo.', true);
        return;
    }
    if (!confirm('Excluir este rascunho?\n\nA O.S. salva no Histórico, se existir, não será apagada.')) return;
    try {
        await removerRascunhoPersistente(alvoId);
        agendarLimpezaMidiasOrfas(1200);
        await carregarRascunhosHistorico();
        mostrarToast('Rascunho excluído.');
    } catch (e) {
        console.error('Falha ao excluir rascunho:', e);
        registrarErroApp('excluirRascunhoHistorico', e);
        mostrarToast('Não foi possível excluir o rascunho.', true);
    }
}

async function carregarHistorico() {
    const seq = ++historicoCarregamentoSeq;
    const list = document.getElementById('historicoList');
    if (!list) return;
    try {
        let historicoMeta = await obterHistoricoSalvo();
        if (seq !== historicoCarregamentoSeq) return;
        historicoMeta = Array.isArray(historicoMeta) ? historicoMeta.filter(doc => doc && idLocalSeguro(doc.id)) : [];
        historicoMeta = await garantirMetadadosHistoricoV94(historicoMeta);
        historicoMeta = ordenarHistoricoParaTela(historicoMeta);
        await carregarRascunhosHistorico(new Set(historicoMeta.map(doc => String(doc.id))));
        if (seq !== historicoCarregamentoSeq) return;

        const contador = document.getElementById('historicoContador');
        if (contador) contador.textContent = `Total: ${historicoMeta.length}`;
        if (historicoMeta.length === 0) {
            list.innerHTML = '<div class="history-empty">Nenhum documento salvo.</div>';
            return;
        }

        list.innerHTML = historicoMeta.map(doc => {
        const badges = [
            `<span class="history-badge">${Number(doc.totalOrdens || 1)} folha${Number(doc.totalOrdens || 1) === 1 ? '' : 's'}</span>`,
            Number(doc.totalFotos || 0) ? `<span class="history-badge">${Number(doc.totalFotos)} foto${Number(doc.totalFotos) === 1 ? '' : 's'}</span>` : '',
            Number(doc.totalPecas || 0) ? `<span class="history-badge">${Number(doc.totalPecas)} peça${Number(doc.totalPecas) === 1 ? '' : 's'}</span>` : '',
            Number(doc.totalChecklists || 0) ? `<span class="history-badge">${Number(doc.totalChecklists)} checklist</span>` : '',
            Number(doc.totalAnexosPdf || 0) ? `<span class="history-badge">${Number(doc.totalAnexosPdf)} PDF anexo</span>` : ''
        ].filter(Boolean).join('');
        const pesquisa = [doc.clientesPesquisa, doc.osNumsPesquisa, doc.equipamentosPesquisa, doc.seriesPesquisa, doc.opsPesquisa, doc.tecnicoResumo].filter(Boolean).join(' | ');
        return `
        <div class="historico-item history-card"
             data-pesquisa="${escapeHTML(pesquisa)}"
             data-cliente="${escapeHTML(doc.clientesPesquisa || doc.clienteEmpresa || '')}"
             data-tecnico="${escapeHTML(doc.tecnicoResumo || '')}"
             data-equipamento="${escapeHTML(doc.equipamentosPesquisa || doc.equipamentoResumo || '')}"
             data-serie="${escapeHTML(doc.seriesPesquisa || '')}"
             data-op="${escapeHTML(doc.opsPesquisa || '')}"
             data-os="${escapeHTML(doc.osNumsPesquisa || doc.osNumResumo || '')}"
             data-datas="${escapeHTML(Array.isArray(doc.datasServico) ? doc.datasServico.join(',') : '')}">
            <div class="history-card-main">
                <div class="history-card-icon" aria-hidden="true">
                    <svg fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414A1 1 0 0118 9.414V19a2 2 0 01-2 2z"></path></svg>
                </div>
                <div class="history-card-content">
                    <h3 class="history-client">${escapeHTML(doc.clienteEmpresa || doc.nomeClienteFinal || 'Desconhecido')}</h3>
                    <div class="history-meta">
                        <span>
                            <svg fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M7 21h10a2 2 0 002-2V9.414a1 1 0 00-.293-.707l-5.414-5.414A1 1 0 0012.586 3H7a2 2 0 00-2 2v14a2 2 0 002 2z"></path></svg>
                            OS #${escapeHTML(doc.osNumResumo || 'N/A')}
                        </span>
                        <span>
                            <svg fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"></path><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"></path></svg>
                            ${escapeHTML(doc.equipamentoResumo || 'Diversos')}
                        </span>
                    </div>
                    ${doc.tecnicoResumo ? `<div class="history-technician">Técnico: ${escapeHTML(doc.tecnicoResumo)}</div>` : ''}
                    <div class="history-badges">${badges}</div>
                    <div class="history-date">${doc.dataAtualizacao ? new Date(doc.dataAtualizacao).toLocaleString('pt-BR') : ''}</div>
                </div>
            </div>
            <div class="history-card-actions">
                <button onclick="apagarDocumento('${doc.id}')" class="history-delete-btn" aria-label="Mover O.S. para lixeira" title="Mover para lixeira">
                    <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"></path></svg>
                </button>
                <button onclick="carregarDocumentoParaEdicao('${doc.id}')" class="history-open-btn">
                    Abrir
                    <svg fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7"></path></svg>
                </button>
            </div>
        </div>`;
        }).join('');
        filtrarHistorico();

    } catch(e) {
        if (seq !== historicoCarregamentoSeq) return;
        console.error('Falha ao carregar histórico:', e);
        registrarErroApp('carregarHistorico', e);
        // Se a tela já tinha O.S. renderizadas, não as apaga por causa de uma leitura transitória.
        if(!list.querySelector('.historico-item')) list.innerHTML = '<div class="history-empty" style="color:#b91c1c;border-color:#fecaca">Falha temporária ao ler o Histórico. Nenhum dado foi apagado. Tente abrir a aba novamente.</div>';
        mostrarToast('Falha temporária ao ler o Histórico. A lista anterior foi preservada.', true);
    }
}

async function carregarDocumentoParaEdicao(id) {
    try {
        const alvoId = String(id || '');
        if (!idLocalSeguro(alvoId)) { mostrarToast('ID da O.S. inválido.', true); return; }
        if (alvoId === String(documentoAtualId) && formularioSujo) {
            switchTab('novaOs');
            mostrarToast('Esta O.S. já está aberta com alterações não salvas.');
            return;
        }
        if (!await confirmarSaidaComAlteracoes(alvoId)) return;

        let docSalvo = await localforage.getItem(`os_doc_${alvoId}`);
        if(!docSalvo) { const histAntigo = await localforage.getItem('historico_os') || []; docSalvo = Array.isArray(histAntigo) ? histAntigo.find(d => d.id === alvoId && d.ordens) : null; }
        if(!docSalvo) { mostrarToast('Erro: Não encontrado.', true); return; }

        const integridadeOk = await verificarIntegridadeDocumento(docSalvo);
        if (integridadeOk === false) alert('⚠️ ATENÇÃO: esta O.S. foi alterada depois de ser selada/assinada. Confira os dados antes de utilizar o documento.');

        let docAbrir = docSalvo;
        const draft = await obterRascunhoDocumento(alvoId);
        if (draft?.ordens?.length) {
            const tDraft = Date.parse(draft.dataAtualizacao || '') || 0;
            const tSalvo = Date.parse(docSalvo.dataAtualizacao || '') || 0;
            if (tDraft > tSalvo && confirm('Existe um rascunho mais recente desta O.S.\n\nDeseja recuperar as alterações não salvas?')) docAbrir = draft;
        }

        await restaurarDadosParaFormulario(docAbrir);
        mostrarToast(docAbrir === draft ? 'Rascunho mais recente recuperado.' : (integridadeOk === false ? 'Carregado com alerta de integridade.' : 'Carregado.'));
    } catch(e) { console.error(e); registrarErroApp('carregarDocumentoParaEdicao', e); mostrarToast('Não foi possível abrir esta O.S.', true); }
}
async function apagarDocumento(id) {
    if(!confirm('Mover esta O.S. para a Lixeira?')) return;
    try { await moverDocumentoParaLixeira(id); if(id === documentoAtualId) await iniciarNovaOS(true); await carregarHistorico(); mostrarToast('O.S. movida para a Lixeira.'); }
    catch(e) { console.error(e); registrarErroApp('apagarDocumento', e); mostrarToast('Não foi possível mover a O.S. para a Lixeira.', true); }
}

function atualizarProgressoPDF(percentual, texto) {
    const overlay = document.getElementById('pdfProgressOverlay'); const barra = document.getElementById('pdfProgressBar'); const txt = document.getElementById('pdfProgressText'); const percent = document.getElementById('pdfProgressPercent');
    if (!overlay || !barra || !txt || !percent) return;
    overlay.classList.remove('hidden'); barra.style.width = percentual + '%'; txt.textContent = texto; percent.textContent = Math.round(percentual) + '%';
    if (percentual >= 100) setTimeout(() => overlay.classList.add('hidden'), 800);
}

async function construirPDFBytes(onProgressCallback) {
    if (!validarCamposObrigatorios()) throw new Error(ultimaMensagemValidacaoObrigatoria || "Preencha os campos obrigatórios!");
    const integridadeMidiasPdf = await verificarIntegridadeMidiasAtual(true);
    if (integridadeMidiasPdf && !integridadeMidiasPdf.ok) throw new Error(`Geração cancelada: ${integridadeMidiasPdf.faltantes[0] || 'há foto/anexo ausente no armazenamento'}.`);
    if (!validarChecklistsAntesPDF()) throw new Error("Geração cancelada para revisão do checklist.");
    if (!dependenciasPdfDisponiveis(false)) throw new Error("Bibliotecas de PDF indisponíveis. Verifique a ligação ou o cache offline.");
    const reportProgress = async (pct, txt) => { if(onProgressCallback) { onProgressCallback(pct, txt); await new Promise(r => setTimeout(r, 15)); } };
    pdfPreviewHotspotsAssinatura = [];
    await reportProgress(5, "A iniciar motor PDF...");
    const blocosOS = document.querySelectorAll('.os-bloco'); const isServicoInterno = verificarServicoInternoGlobal(); const cb = (eid) => document.getElementById(eid).checked ? "[X]" : "[ ]";
    const { jsPDF } = window.jspdf; const { PDFDocument, rgb, StandardFonts } = window.PDFLib; const masterPdf = await PDFDocument.create();
    let finalW = 0, finalH = 0; if (imgObject && logoImgData) { let ratio = Math.min(45 / imgObject.width, 15 / imgObject.height); finalW = imgObject.width * ratio; finalH = imgObject.height * ratio; }
    const margemTopoSegura = Math.max(35, 10 + finalH + 5);
    await reportProgress(10, "A compilar formulários...");
    for (let idx = 0; idx < blocosOS.length; idx++) {
        let basePct = 10 + (idx / blocosOS.length) * 75; await reportProgress(basePct, `A processar OS ${idx + 1} de ${blocosOS.length}...`);
        const b = blocosOS[idx]; const id = b.getAttribute('data-id'); const docOS = new jsPDF();
        docOS.setFont("helvetica", "bold"); docOS.setFontSize(13); docOS.text("RELATÓRIO DE ORDEM DE SERVIÇO", 105, 18, { align: "center" });
        let cy = Math.max(30, 10 + finalH + 6); docOS.setFontSize(9); docOS.setFont("helvetica", "normal");
        docOS.text(`CLIENTE: ${truncarStr(getVal('cliente', id), 45)}`, 15, cy); docOS.text(`OS Nº: ${truncarStr(getVal('osNum', id), 20)}`, 140, cy);
        cy += 6; docOS.text(`EQUIP: ${truncarStr(getVal('equipamento', id), 45)}`, 15, cy); docOS.text(`MODELO: ${truncarStr(getVal('modelo', id), 25)}`, 140, cy);
        cy += 6; docOS.text(`SÉRIE: ${truncarStr(getVal('serie', id), 45)}`, 15, cy); docOS.text(`TAG: ${truncarStr(getVal('tag', id), 25)}`, 140, cy);
        const numeroOp = getVal('op', id).trim(); cy += 6; docOS.text(`NÚMERO DE OP: ${truncarStr(numeroOp, 55)}`, 15, cy);
        // v115: opções em três colunas mais largas para textos longos não se sobreporem.
        cy += 8; docOS.setFontSize(8);
        docOS.text(`${cb('cbOrcamento_'+id)} ORÇAMENTO`, 15, cy); docOS.text(`${cb('cbInstalacao_'+id)} INSTALAÇÃO`, 80, cy); docOS.text(`${cb('cbServInterno_'+id)} SERV INTERNO`, 145, cy);
        cy += 6; docOS.text(`${cb('cbGarantia_'+id)} EQUIPAMENTO EM GARANTIA`, 15, cy); docOS.text(`${cb('cbMontagemSala_'+id)} MONTAGEM SALA`, 80, cy); docOS.text(`${cb('cbServExterno_'+id)} SERV EXTERNO`, 145, cy);
        cy += 6; docOS.text(`${cb('cbContrato_'+id)} CONTRATO`, 15, cy); docOS.text(`${cb('cbQualificacao_'+id)} QUALIFICAÇÃO`, 80, cy); docOS.text(`${cb('cbServicoGarantia_'+id)} SERVIÇO EM GARANTIA`, 145, cy);
        docOS.setFontSize(9);
        // v116: a descrição não usa mais autoTable. Em alguns Androids/PDF viewers,
        // o autoTable podia aplicar espaçamento irregular entre caracteres em linhas longas.
        // Normalizamos somente caracteres invisíveis e desenhamos o texto diretamente no jsPDF.
        const descricaoPdf = String(getVal('descricao', id) || ' ')
            .normalize('NFC')
            .replace(/\u00A0/g, ' ')
            .replace(/[\u200B-\u200D\u2060\uFEFF]/g, '')
            .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
            .replace(/\r\n?/g, '\n');
        docOS.setFont("helvetica", "normal");
        const larguraDescricao = 172;
        const linhasDescricao = [];
        descricaoPdf.split('\n').forEach(paragrafo => {
            const limpo = String(paragrafo || '');
            if (!limpo) linhasDescricao.push('');
            else linhasDescricao.push(...docOS.splitTextToSize(limpo, larguraDescricao));
        });
        const alturaLinhaDescricao = 4.2;
        const alturaCaixaDescricao = Math.max(10, 8 + (Math.max(1, linhasDescricao.length) * alturaLinhaDescricao));
        if (cy + 12 + alturaCaixaDescricao > 270) { docOS.addPage(); cy = margemTopoSegura; }
        cy += 8;
        docOS.setFont("helvetica", "bold"); docOS.text("DESCRIÇÃO", 15, cy);
        docOS.setFont("helvetica", "normal"); cy += 4;
        docOS.setDrawColor(150,150,150); docOS.setLineWidth(0.2);
        docOS.rect(15, cy, 180, alturaCaixaDescricao);
        let yDescricao = cy + 5.2;
        for (const linha of (linhasDescricao.length ? linhasDescricao : [' '])) {
            docOS.text(linha || ' ', 19, yDescricao);
            yDescricao += alturaLinhaDescricao;
        }
        cy += alturaCaixaDescricao + 8;
        if (cy > 270) { docOS.addPage(); cy = margemTopoSegura; }
        docOS.setFont("helvetica", "bold"); docOS.text("PEÇAS", 15, cy); cy+=4; let tb = []; const pRows = b.querySelectorAll('.peca-row-item');
        for(let i=0; i<pRows.length; i+=2) { let r1=pRows[i], r2=pRows[i+1]; let r1q=r1.querySelector('.q').value, r1n=r1.querySelector('.n').value, r1c=r1.querySelector('.c').value; let r2q=r2?r2.querySelector('.q').value:'', r2n=r2?r2.querySelector('.n').value:'', r2c=r2?r2.querySelector('.c').value:''; if(r1q||r1n||r1c||r2q||r2n||r2c) tb.push([r1q, r1n, r1c, '', r2q, r2n, r2c]); }
        if(tb.length===0) tb.push(['','','','','','','']);
        docOS.autoTable({ startY: cy, margin: { left: 15, right: 15, top: margemTopoSegura, bottom: 20 }, theme: 'grid', styles: { fontSize: 8, cellPadding: 2, lineWidth: 0.2, lineColor: [150, 150, 150] }, headStyles: { fillColor: [16, 185, 129], textColor: [255, 255, 255] }, head: [['Qtd', 'Nome', 'Cód', '', 'Qtd', 'Nome', 'Cód']], body: tb, columnStyles: { 0: { cellWidth: 10 }, 1: { cellWidth: 50 }, 2: { cellWidth: 28 }, 3: { cellWidth: 4 }, 4: { cellWidth: 10 }, 5: { cellWidth: 50 }, 6: { cellWidth: 28 } }, didDrawCell: function(data) { if (data.column.index === 3) { docOS.setFillColor(255, 255, 255); docOS.rect(data.cell.x, data.cell.y - 0.5, data.cell.width, data.cell.height + 1, 'F'); } } });
        cy = docOS.lastAutoTable.finalY + 6; if (cy > 250) { docOS.addPage(); cy = margemTopoSegura; }
        docOS.setFont("helvetica", "bold"); docOS.text("LIBERAÇÃO", 15, cy); docOS.setFont("helvetica", "normal");
        cy+=4; let obsText = `OBS: ${getVal('liberacaoObs', id)}`; let obsLines = docOS.splitTextToSize(obsText, 180); docOS.text(obsLines, 15, cy); cy += (obsLines.length * 4) + 2;
        docOS.text(`Status: ${cb('stOk_'+id)} OK  ${cb('stRes_'+id)} RESTRIÇÃO`, 15, cy); 
        const isItemMontagem = document.getElementById(`cbMontagemSala_${id}`).checked; const isItemInterno = document.getElementById(`cbServInterno_${id}`).checked;
        if (cy > 270) { docOS.addPage(); cy = margemTopoSegura; }
        if (isItemMontagem) {
            docOS.text(`Reagendar: ${cb('reSim_'+id)} Sim  ${cb('reNao_'+id)} Não`, 120, cy); cy+=8;
            docOS.text(`DATA INÍCIO: ${getVal('dtInicio', id).split('-').reverse().join('/')}`, 15, cy);
            docOS.text(`DATA FINAL: ${getVal('dtFim', id).split('-').reverse().join('/')}`, 75, cy);
            docOS.text(`TOTAL DE DIAS: ${getVal('totalDias', id)}`, 140, cy);
        } else if (!isItemInterno) {
            docOS.text(`Reagendar: ${cb('reSim_'+id)} Sim  ${cb('reNao_'+id)} Não`, 120, cy); cy+=8;
            const resumoExt = recalcularResumoDiasExternos(id);
            const diasExt = resumoExt.dias.length ? resumoExt.dias : [{ data:getVal('dt',id), chegada:getVal('hc',id), inicio:getVal('hi',id), fim:getVal('hs',id) }];
            const corpoDias = diasExt.map(d => [
                String(d.data || '').split('-').reverse().join('/'), d.chegada || '', d.inicio || '', d.fim || ''
            ]);
            docOS.autoTable({
                startY: cy,
                margin: { left: 15, right: 15, top: margemTopoSegura, bottom: 20 },
                theme: 'grid',
                head: [['DATA', 'CHEGADA CLIENTE', 'INÍCIO TRABALHO', 'FINALIZAÇÃO']],
                body: corpoDias,
                styles: { fontSize: 8, cellPadding: 2.2, lineWidth: 0.2, lineColor: [160,160,160], halign:'center' },
                headStyles: { fillColor: [71,85,105], textColor: [255,255,255], fontStyle:'bold' }
            });
            cy = docOS.lastAutoTable.finalY + 6;
            if (cy > 268) { docOS.addPage(); cy = margemTopoSegura; }
            docOS.setFont('helvetica','bold');
            docOS.text(`TOTAL DE DIAS: ${resumoExt.qtdDias}`, 15, cy);
            docOS.text(`TOTAL HORAS: ${resumoExt.totalHoras}`, 75, cy);
            docOS.setFont('helvetica','normal');
        } else {
            cy+=10;
            const dataInterna = getVal('dt', id) || getVal('dtInicio', id);
            const inicioInterno = getVal('hiInterno', id); const fimInterno = getVal('hfInterno', id); const totalInterno = getVal('thInterno', id);
            const cronoLegada = b.dataset.cronoInternaLegada === '1';
            if (cronoLegada && !inicioInterno && !fimInterno && !totalInterno) {
                // Compatibilidade visual para O.S. internas gravadas antes da v98.
                docOS.text(`DATA INÍCIO: ${getVal('dtInicio', id).split('-').reverse().join('/')}`, 15, cy);
                docOS.text(`DATA FINAL: ${getVal('dtFim', id).split('-').reverse().join('/')}`, 75, cy);
                docOS.text(`TOTAL DE DIAS: ${getVal('totalDias', id)}`, 140, cy);
            } else {
                docOS.text(`DATA: ${dataInterna.split('-').reverse().join('/')}`, 15, cy);
                docOS.text(`INÍCIO: ${inicioInterno}`, 75, cy);
                docOS.text(`FIM: ${fimInterno}`, 120, cy);
                docOS.text(`TOTAL HORAS: ${totalInterno}`, 155, cy);
            }
        }
        const fotoItems = document.getElementById(`fotosContainer_${id}`).querySelectorAll('.foto-item');
        if (fotoItems.length > 0) {
            cy += 12; if (cy > 260) { docOS.addPage(); cy = margemTopoSegura; } docOS.setFont("helvetica", "bold"); docOS.setFontSize(10); docOS.text("EVIDÊNCIAS FOTOGRÁFICAS", 15, cy); cy += 8;
            // v78: layout inteligente. Fotos horizontais usam praticamente toda a largura
            // da folha para preservar detalhes; fotos verticais continuam duas por linha.
            let col = 0; let maxRowH = 0; let startY = cy;
            const limiteInferiorFotos = 260;
            const avancarLinhaRetrato = () => {
                if (col > 0) { startY += maxRowH + 10; col = 0; maxRowH = 0; }
            };
            for(let f = 0; f < fotoItems.length; f++) {
                let fotoPct = basePct + ((f / fotoItems.length) * (75 / blocosOS.length) * 0.7); await reportProgress(fotoPct, `Anexando foto ${f + 1} de ${fotoItems.length} (OS ${idx + 1})...`);
                const fItem = fotoItems[f]; const mediaId = fItem.querySelector('.foto-media-id')?.value || ''; const base64 = fItem.querySelector('.foto-b64')?.value || ''; const desc = fItem.querySelector('.foto-desc').value;
                let fonteImagem = base64; let objectUrlTemporaria = null;
                const osIdentificacao = getVal('osNum', id).trim() || `posição ${idx + 1}`;
                const fotoIdentificacao = `foto ${f + 1} da O.S. ${osIdentificacao}`;
                try {
                    if (mediaId) {
                        const blobFoto = await obterBlobMidia(MEDIA_PHOTO_PREFIX, mediaId);
                        if (!blobFoto) throw new Error(`Evidência fotográfica indisponível: ${fotoIdentificacao}. O PDF foi cancelado para não gerar um relatório incompleto.`);
                        objectUrlTemporaria = URL.createObjectURL(blobFoto); fonteImagem = objectUrlTemporaria;
                    } else if (!dataUrlImagemSegura(base64)) {
                        throw new Error(`Evidência fotográfica inválida: ${fotoIdentificacao}. O PDF foi cancelado para não gerar um relatório incompleto.`);
                    }
                    const imagemCarregada = await new Promise((resolve) => {
                        const i = new Image();
                        i.onload = () => resolve(i);
                        i.onerror = () => resolve(null);
                        i.src = fonteImagem;
                    });
                    if (!imagemCarregada) throw new Error(`Não foi possível abrir ${fotoIdentificacao}. O PDF foi cancelado para não ocultar uma evidência.`);

                    const imgW = imagemCarregada.naturalWidth || imagemCarregada.width || 1;
                const imgH = imagemCarregada.naturalHeight || imagemCarregada.height || 1;
                const horizontal = imgW > imgH * 1.08;

                if (horizontal) {
                    // Fecha uma eventual linha de fotos verticais antes da foto panorâmica.
                    avancarLinhaRetrato();
                    const boxW = 180;
                    let renderW = boxW;
                    let renderH = (imgH / imgW) * renderW;
                    const maxH = 92;
                    if (renderH > maxH) { renderH = maxH; renderW = (imgW / imgH) * maxH; }
                    const textLines = docOS.splitTextToSize(desc, boxW);
                    const totalElementH = renderH + 5 + (textLines.length * 3.5);
                    if (startY + totalElementH > limiteInferiorFotos) { docOS.addPage(); startY = margemTopoSegura; }
                    const boxX = 15;
                    const imgX = boxX + (boxW - renderW) / 2;
                    docOS.addImage(imagemCarregada, 'JPEG', imgX, startY, renderW, renderH);
                    docOS.setFont("helvetica", "normal"); docOS.setFontSize(8);
                    docOS.text(textLines, boxX, startY + renderH + 5);
                    startY += totalElementH + 10;
                } else {
                    const boxW = 85;
                    let renderW = boxW;
                    let renderH = (imgH / imgW) * renderW;
                    const maxH = 72;
                    if (renderH > maxH) { renderH = maxH; renderW = (imgW / imgH) * maxH; }
                    const textLines = docOS.splitTextToSize(desc, boxW);
                    const totalElementH = renderH + 5 + (textLines.length * 3.5);

                    // Se a segunda foto da linha não couber, deixa a primeira sozinha e
                    // continua na linha/página seguinte, sem sobrepor rodapé.
                    if (col === 1 && startY + totalElementH > limiteInferiorFotos) avancarLinhaRetrato();
                    if (col === 0 && startY + totalElementH > limiteInferiorFotos) { docOS.addPage(); startY = margemTopoSegura; }

                    const boxX = col === 0 ? 15 : 110;
                    const imgX = boxX + (boxW - renderW) / 2;
                    docOS.addImage(imagemCarregada, 'JPEG', imgX, startY, renderW, renderH);
                    docOS.setFont("helvetica", "normal"); docOS.setFontSize(8);
                    docOS.text(textLines, boxX, startY + renderH + 5);
                    if (totalElementH > maxRowH) maxRowH = totalElementH;
                    col++;
                    if (col === 2) avancarLinhaRetrato();
                }

                } finally {
                    if (objectUrlTemporaria) URL.revokeObjectURL(objectUrlTemporaria);
                }
            }
            avancarLinhaRetrato();
            cy = startY;
        }
        const paginasDestaOS = docOS.internal.getNumberOfPages();
        for (let i = 1; i <= paginasDestaOS; i++) { docOS.setPage(i); if (imgObject && logoImgData) docOS.addImage(logoImgData, logoImgFormat || 'PNG', 15, 10, finalW, finalH); }
        const osBuffer = docOS.output('arraybuffer'); const osPdfLib = await PDFDocument.load(osBuffer);
        const osPages = await masterPdf.copyPages(osPdfLib, osPdfLib.getPageIndices()); osPages.forEach((p) => masterPdf.addPage(p));
        if (obterChecklistDoCampo(id)) {
            await reportProgress(Math.min(basePct + 5, 86), `A incluir checklist da OS ${idx + 1}...`);
            await adicionarChecklistAoMaster(masterPdf, id, PDFDocument, StandardFonts, rgb);
        }
        const anexoMediaId = getVal('anexoMediaId', id);
        const anexoB64 = getVal('anexoBase64', id);
        if (anexoMediaId || anexoB64) {
            try {
                let bytes;
                if (anexoMediaId) {
                    const blobAnexo = await obterBlobMidia(MEDIA_PDF_PREFIX, anexoMediaId);
                    if (!blobAnexo) throw new Error('PDF Blob não encontrado');
                    bytes = new Uint8Array(await blobAnexo.arrayBuffer());
                } else {
                    const respostaAnexo = await fetch(anexoB64);
                    bytes = new Uint8Array(await respostaAnexo.arrayBuffer());
                }
                const anexoPdf = await PDFDocument.load(bytes);
                const anexoPages = await masterPdf.copyPages(anexoPdf, anexoPdf.getPageIndices());
                anexoPages.forEach((p) => masterPdf.addPage(p));
            } catch (e) {
                console.error('Falha ao incorporar PDF anexo:', e);
                throw new Error(`PDF cancelado: o PDF anexo da O.S. #${getVal('osNum', id) || id} está ausente ou inválido.`);
            }
        }
    }
    await reportProgress(88, "A gerar secção de assinaturas...");
    const docSig = new jsPDF();
    if (imgObject && logoImgData) docSig.addImage(logoImgData, logoImgFormat || 'PNG', 15, 10, finalW, finalH); let fy = Math.max(35, 10 + finalH + 10);
    docSig.setFont("helvetica", "bold"); docSig.setFontSize(12); docSig.text(isServicoInterno ? "ASSINATURA DO TÉCNICO" : "ASSINATURAS GERAIS", 105, 20, {align:"center"});
    docSig.setFontSize(9); docSig.setFont("helvetica", "normal"); docSig.text("Este documento consolida as OS, as evidências visuais e aprova os serviços executados.", 15, fy); fy+=25;
    const assinaturaBaseY = fy;
    if (isServicoInterno) {
        docSig.line(60, fy+15, 150, fy+15); if(padTecnico && !padTecnico.isEmpty()) docSig.addImage(padTecnico.toDataURL(), 'PNG', 75, fy-8, 60, 20);
        fy+=18; docSig.text("TÉCNICO RESPONSÁVEL", 105, fy, {align:"center"}); fy+=8; docSig.text(`Nome: ${document.getElementById('tecnico').value || 'Não preenchido'}`, 60, fy);
    } else {
        docSig.line(15, fy+15, 95, fy+15); docSig.line(110, fy+15, 195, fy+15);
        if(padTecnico && !padTecnico.isEmpty()) docSig.addImage(padTecnico.toDataURL(), 'PNG', 25, fy-8, 50, 20);
        if(padCliente && !padCliente.isEmpty()) docSig.addImage(padCliente.toDataURL(), 'PNG', 120, fy-8, 50, 20);
        fy+=18; docSig.text("TÉCNICO", 40, fy); docSig.text("CLIENTE", 140, fy);
        fy+=8; docSig.text(`Nome: ${document.getElementById('tecnico').value || 'Não preenchido'}`, 15, fy); 
        let pId = document.querySelector('.os-bloco').getAttribute('data-id'); docSig.text(`Empresa: ${getVal('cliente', pId).trim() || 'Empresa não informada'}`, 110, fy); fy += 5; docSig.text(`Nome: ${document.getElementById('nomeClienteFinal').value}`, 110, fy);
        let cargoCli = document.getElementById('cargo').value.trim(); let setorCli = document.getElementById('setor').value.trim();
        if (cargoCli || setorCli) { let infoCli = []; if (cargoCli) infoCli.push(`Cargo: ${cargoCli}`); if (setorCli) infoCli.push(`Setor: ${setorCli}`); fy += 5; docSig.setFontSize(8); docSig.setTextColor(100, 100, 100); docSig.text(infoCli.join(' | '), 110, fy); docSig.setTextColor(0, 0, 0); }
        fy+=20; docSig.setFontSize(8); docSig.setFont("helvetica", "italic"); docSig.text("Obs: a assinatura deste relatório implica na aceitação dos serviços executados e posterior cobrança.", 105, fy, {align: "center"});
    }
    const sigBuffer = docSig.output('arraybuffer'); const sigPdfLib = await PDFDocument.load(sigBuffer); const sigPages = await masterPdf.copyPages(sigPdfLib, sigPdfLib.getPageIndices()); sigPages.forEach((p) => masterPdf.addPage(p));
    const paginaAssinatura = masterPdf.getPageCount();
    // Áreas clicáveis invisíveis na pré-visualização. As coordenadas sig* correspondem
    // exatamente à imagem da assinatura no PDF e permitem atualização visual sem recarregar a folha.
    pdfPreviewHotspotsAssinatura = isServicoInterno
        ? [{ pagina: paginaAssinatura, alvo: 'tecnico', x: 55, y: assinaturaBaseY - 12, w: 100, h: 34, sigX: 75, sigY: assinaturaBaseY - 8, sigW: 60, sigH: 20 }]
        : [
            { pagina: paginaAssinatura, alvo: 'tecnico', x: 12, y: assinaturaBaseY - 12, w: 88, h: 34, sigX: 25, sigY: assinaturaBaseY - 8, sigW: 50, sigH: 20 },
            { pagina: paginaAssinatura, alvo: 'cliente', x: 107, y: assinaturaBaseY - 12, w: 90, h: 34, sigX: 120, sigY: assinaturaBaseY - 8, sigW: 50, sigH: 20 }
          ];
    await reportProgress(95, "A finalizar compressão e empacotamento...");
    const fonteNormal = await masterPdf.embedFont(StandardFonts.Helvetica); const todasAsPaginas = masterPdf.getPages();
    const textoAuditoria = `Documento gerado eletronicamente por ${document.getElementById('tecnico').value || "Não Identificado"} em ${new Date().toLocaleDateString('pt-BR')}.`;
    const textoKmRodape = obterResumoKmRodape();
    todasAsPaginas.forEach((pagina, idx) => {
        const { width } = pagina.getSize();
        pagina.drawText(textoAuditoria, { x: 15, y: 15, size: 6, font: fonteNormal, color: rgb(0.6, 0.6, 0.6) });
        const textoPags = `Página ${idx + 1} de ${todasAsPaginas.length}`;
        pagina.drawText(textoPags, { x: width - fonteNormal.widthOfTextAtSize(textoPags, 8) - 15, y: 15, size: 8, font: fonteNormal, color: rgb(0.5, 0.5, 0.5) });
        if (textoKmRodape && idx === todasAsPaginas.length - 1) {
            const larguraKm = fonteNormal.widthOfTextAtSize(textoKmRodape, 6);
            pagina.drawText(textoKmRodape, { x: Math.max(15, (width - larguraKm) / 2), y: 7, size: 6, font: fonteNormal, color: rgb(0.45, 0.45, 0.45) });
        }
    });
    const finalPDF = await masterPdf.save(); await reportProgress(100, "Concluído!"); return finalPDF;
}

function atualizarControlesPreview() {
    const controles = document.getElementById('previewPageControls'); const info = document.getElementById('previewModoInfo');
    const texto = document.getElementById('previewPageText'); const ant = document.getElementById('previewPrev'); const prox = document.getElementById('previewNext');
    if (!pdfPreviewDoc) { controles?.classList.add('hidden'); if(info) info.textContent=''; return; }
    if (pdfPreviewModoEconomico) {
        controles?.classList.remove('hidden'); if(info) info.textContent = 'Documento > 10 MB • modo econômico de memória';
        if(texto) texto.textContent = `Página ${pdfPreviewPaginaAtual} de ${pdfPreviewDoc.numPages}`;
        if(ant) ant.disabled = pdfPreviewPaginaAtual <= 1; if(prox) prox.disabled = pdfPreviewPaginaAtual >= pdfPreviewDoc.numPages;
    } else { controles?.classList.add('hidden'); if(info) info.textContent = `${pdfPreviewDoc.numPages} página(s) • visualização completa`; }
}

function liberarCanvasesPreview() {
    const wrapper = document.getElementById('pdfPagesWrapper'); if (!wrapper) return;
    wrapper.querySelectorAll('canvas').forEach(c => { c.width = 0; c.height = 0; });
    wrapper.replaceChildren();
}

function criarEstruturaPaginaPreview(numero, viewport) {
    const paginaEl = document.createElement('div');
    paginaEl.className = 'pdf-preview-page relative bg-white shadow-xl border border-gray-300 shrink-0';
    paginaEl.dataset.previewPage = String(numero);
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { alpha: false });
    canvas.height = viewport.height; canvas.width = viewport.width;
    canvas.className = 'pdf-page-canvas bg-white block w-full h-auto';
    paginaEl.appendChild(canvas);
    document.getElementById('pdfPagesWrapper').appendChild(paginaEl);
    return { paginaEl, canvas, ctx };
}

function adicionarHotspotsAssinaturaPreview(paginaEl, numeroPagina) {
    if (!paginaEl || !Array.isArray(pdfPreviewHotspotsAssinatura)) return;
    const A4_W = 210, A4_H = 297;
    pdfPreviewHotspotsAssinatura.filter(h => h.pagina === numeroPagina).forEach(h => {
        const btn = document.createElement('button');
        btn.type = 'button';
        // v72: a folha deve parecer um PDF normal. A área é clicável, porém totalmente invisível.
        btn.className = 'pdf-signature-hotspot absolute z-10 border-0 bg-transparent p-0 m-0 cursor-pointer outline-none';
        btn.style.left = `${(h.x / A4_W) * 100}%`;
        btn.style.top = `${(h.y / A4_H) * 100}%`;
        btn.style.width = `${(h.w / A4_W) * 100}%`;
        btn.style.height = `${(h.h / A4_H) * 100}%`;
        btn.style.webkitTapHighlightColor = 'transparent';
        btn.style.touchAction = 'manipulation';
        btn.dataset.signatureTarget = h.alvo;
        btn.dataset.signaturePage = String(numeroPagina);
        btn.dataset.sigX = String(h.sigX ?? h.x);
        btn.dataset.sigY = String(h.sigY ?? h.y);
        btn.dataset.sigW = String(h.sigW ?? h.w);
        btn.dataset.sigH = String(h.sigH ?? h.h);
        const pad = h.alvo === 'cliente' ? padCliente : padTecnico;
        const assinado = Boolean(pad && !pad.isEmpty());
        btn.setAttribute('aria-label', `${assinado ? 'Alterar' : 'Adicionar'} assinatura ${h.alvo === 'cliente' ? 'do cliente' : 'do técnico'}`);
        btn.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); abrirAssinaturaPeloPreview(h.alvo); });
        paginaEl.appendChild(btn);
    });
}

function aplicarAssinaturaVisualImediataPreview(alvo) {
    const A4_W = 210, A4_H = 297;
    const pad = alvo === 'cliente' ? padCliente : padTecnico;
    const dataUrl = pad && !pad.isEmpty() ? pad.toDataURL() : '';
    document.querySelectorAll(`.pdf-signature-hotspot[data-signature-target="${alvo}"]`).forEach(btn => {
        const paginaEl = btn.closest('.pdf-preview-page');
        if (!paginaEl) return;
        paginaEl.querySelectorAll(`.pdf-signature-live-patch[data-signature-target="${alvo}"]`).forEach(el => el.remove());

        const sigX = Number(btn.dataset.sigX || 0), sigY = Number(btn.dataset.sigY || 0);
        const sigW = Number(btn.dataset.sigW || 0), sigH = Number(btn.dataset.sigH || 0);
        if (!(sigW > 0 && sigH > 0)) return;

        // A pequena placa branca cobre somente o desenho anterior da assinatura, sem tocar na linha do relatório.
        // Assim alterar/remover também parece instantâneo enquanto o novo PDF é preparado fora da tela.
        const patch = document.createElement('div');
        patch.className = 'pdf-signature-live-patch absolute pointer-events-none bg-white overflow-hidden';
        patch.dataset.signatureTarget = alvo;
        // v83: esta camada é parte visual da folha do PDF, não da interface.
        // Força branco para o modo escuro nunca transformar a assinatura em um retângulo escuro.
        patch.style.setProperty('background-color', '#ffffff', 'important');
        patch.style.colorScheme = 'light';
        patch.style.zIndex = '9';
        patch.style.left = `${(sigX / A4_W) * 100}%`;
        patch.style.top = `${(sigY / A4_H) * 100}%`;
        patch.style.width = `${(sigW / A4_W) * 100}%`;
        patch.style.height = `${(sigH / A4_H) * 100}%`;
        if (dataUrl) {
            const img = document.createElement('img');
            img.src = dataUrl;
            img.alt = '';
            img.className = 'w-full h-full object-contain block';
            img.draggable = false;
            patch.appendChild(img);
        }
        paginaEl.appendChild(patch);
        btn.setAttribute('aria-label', `${dataUrl ? 'Alterar' : 'Adicionar'} assinatura ${alvo === 'cliente' ? 'do cliente' : 'do técnico'}`);
    });
}

function atualizarLinkPreviewSemRecarregar(bytesPdf) {
    const blob = new Blob([bytesPdf], { type: 'application/pdf' });
    const novaUrl = URL.createObjectURL(blob);
    const urlAnterior = objUrlPreview;
    objUrlPreview = novaUrl;
    const link = document.getElementById('linkPreviewExt');
    if (link) link.href = novaUrl;
    if (urlAnterior) setTimeout(() => { try { URL.revokeObjectURL(urlAnterior); } catch (_) {} }, 0);
}

async function substituirPaginaAssinaturaSemPiscar(novoPdfDoc, paginaNumero) {
    const paginaEl = document.querySelector(`.pdf-preview-page[data-preview-page="${paginaNumero}"]`);
    const canvasAtual = paginaEl?.querySelector('canvas');
    if (!paginaEl || !canvasAtual || !novoPdfDoc) return;

    const novaPagina = await novoPdfDoc.getPage(paginaNumero);
    const baseViewport = novaPagina.getViewport({ scale: 1 });
    const escala = canvasAtual.width > 0 && baseViewport.width > 0 ? canvasAtual.width / baseViewport.width : (window.innerWidth > 600 ? 2.0 : 1.8);
    const viewport = novaPagina.getViewport({ scale: escala });
    const temporario = document.createElement('canvas');
    temporario.width = Math.max(1, Math.round(viewport.width));
    temporario.height = Math.max(1, Math.round(viewport.height));
    const ctxTmp = temporario.getContext('2d', { alpha: false });
    if (!ctxTmp) return;
    await novaPagina.render({ canvasContext: ctxTmp, viewport }).promise;

    // Só troca os pixels quando a nova página inteira está pronta; não há tela branca, salto ou mudança de scroll.
    const ctxAtual = canvasAtual.getContext('2d', { alpha: false });
    if (!ctxAtual) return;
    if (canvasAtual.width !== temporario.width || canvasAtual.height !== temporario.height) {
        canvasAtual.width = temporario.width;
        canvasAtual.height = temporario.height;
    }
    ctxAtual.drawImage(temporario, 0, 0, canvasAtual.width, canvasAtual.height);
    temporario.width = 1; temporario.height = 1;
    paginaEl.querySelectorAll('.pdf-signature-live-patch').forEach(el => el.remove());
}

async function renderizarPaginaPreview(numero) {
    if (!pdfPreviewDoc) return;
    const alvo = Math.max(1, Math.min(Number(numero)||1, pdfPreviewDoc.numPages));
    if (pdfPreviewRenderTask) { try { pdfPreviewRenderTask.cancel(); } catch(_) {} pdfPreviewRenderTask = null; }
    liberarCanvasesPreview(); pdfPreviewPaginaAtual = alvo;
    const page = await pdfPreviewDoc.getPage(alvo);
    const viewport = page.getViewport({scale: window.innerWidth > 600 ? 2.0 : 1.6});
    const { paginaEl, canvas, ctx } = criarEstruturaPaginaPreview(alvo, viewport);
    pdfPreviewRenderTask = page.render({canvasContext:ctx, viewport});
    try { await pdfPreviewRenderTask.promise; } catch(e) { if(e?.name !== 'RenderingCancelledException') throw e; } finally { pdfPreviewRenderTask = null; }
    adicionarHotspotsAssinaturaPreview(paginaEl, alvo);
    if (previewPdfSujoPorAssinatura) { aplicarAssinaturaVisualImediataPreview('tecnico'); aplicarAssinaturaVisualImediataPreview('cliente'); }
    atualizarZoomPdf(); atualizarControlesPreview();
    const container = document.getElementById('pdfRenderContainer'); if(container){container.scrollLeft=0;container.scrollTop=0;}
}

async function navegarPreview(delta) { if (pdfPreviewModoEconomico && pdfPreviewDoc) await renderizarPaginaPreview(pdfPreviewPaginaAtual + Number(delta || 0)); }

async function carregarBytesNoPreview(bytesPdf, focarAssinatura = false) {
    if(objUrlPreview) URL.revokeObjectURL(objUrlPreview);
    const blob = new Blob([bytesPdf], { type: 'application/pdf' });
    objUrlPreview = URL.createObjectURL(blob);
    const link = document.getElementById('linkPreviewExt'); if (link) link.href = objUrlPreview;

    liberarCanvasesPreview();
    if (pdfPreviewRenderTask) { try { pdfPreviewRenderTask.cancel(); } catch(_) {} pdfPreviewRenderTask = null; }
    if (pdfPreviewDoc) { try { pdfPreviewDoc.destroy(); } catch(_) {} pdfPreviewDoc = null; }

    pdfPreviewDoc = await pdfjsLib.getDocument({data: bytesPdf}).promise;
    pdfPreviewModoEconomico = blob.size > PDF_PREVIEW_ECONOMICO_BYTES || pdfPreviewDoc.numPages > PDF_PREVIEW_ECONOMICO_PAGINAS;
    const paginaAssinatura = pdfPreviewHotspotsAssinatura[0]?.pagina || pdfPreviewDoc.numPages;

    if (pdfPreviewModoEconomico) {
        await renderizarPaginaPreview(focarAssinatura ? paginaAssinatura : 1);
    } else {
        const wrapper = document.getElementById('pdfPagesWrapper');
        for(let num = 1; num <= pdfPreviewDoc.numPages; num++) {
            const page = await pdfPreviewDoc.getPage(num);
            const viewport = page.getViewport({scale: window.innerWidth > 600 ? 2.0 : 1.8});
            const { paginaEl, canvas, ctx } = criarEstruturaPaginaPreview(num, viewport);
            const task = page.render({canvasContext: ctx, viewport});
            await task.promise;
            adicionarHotspotsAssinaturaPreview(paginaEl, num);
        }
        atualizarZoomPdf(); atualizarControlesPreview();
        const container = document.getElementById('pdfRenderContainer');
        if (container) {
            container.scrollLeft = 0;
            if (focarAssinatura) {
                const alvo = wrapper.querySelector(`[data-preview-page="${paginaAssinatura}"]`);
                container.scrollTop = alvo ? Math.max(0, alvo.offsetTop - 12) : container.scrollHeight;
            } else container.scrollTop = 0;
        }
    }
}

async function atualizarPreviewAposAssinatura(alvo) {
    const modal = document.getElementById('modalPreviewPDF');
    if (!modal || modal.classList.contains('hidden')) return;
    // v73: não recompila mais o relatório inteiro logo após a assinatura.
    // A camada visual já mostra a assinatura instantaneamente e o PDF definitivo
    // é reconstruído apenas quando o usuário solicitar Download/Compartilhar.
    previewPdfSujoPorAssinatura = true;
    aplicarAssinaturaVisualImediataPreview(alvo);
}

async function baixarPreviewPDF(event) {
    if (event?.preventDefault) event.preventDefault();
    const link = document.getElementById('linkPreviewExt');
    if (!link) return false;
    const textoOriginal = link.textContent;
    try {
        link.classList.add('opacity-60', 'pointer-events-none');
        link.textContent = previewPdfSujoPorAssinatura ? 'Preparando…' : 'Download';
        if (previewPdfSujoPorAssinatura || !objUrlPreview) {
            const bytesPdf = await construirPDFBytes(null);
            atualizarLinkPreviewSemRecarregar(bytesPdf);
            // Só no momento do download atualiza também o documento interno do PDF.js.
            // Assim, se o usuário continuar navegando depois de baixar, a assinatura permanece nas páginas renderizadas futuramente.
            if (typeof pdfjsLib !== 'undefined') {
                const dadosPdf = bytesPdf instanceof Uint8Array ? bytesPdf.slice() : new Uint8Array(bytesPdf);
                const novoDoc = await pdfjsLib.getDocument({ data: dadosPdf }).promise;
                const anterior = pdfPreviewDoc; pdfPreviewDoc = novoDoc;
                if (anterior && anterior !== novoDoc) { try { await anterior.destroy(); } catch (_) {} }
            }
            previewPdfSujoPorAssinatura = false;
        }
        if (!objUrlPreview) throw new Error('PDF de pré-visualização indisponível.');
        const a = document.createElement('a');
        a.href = objUrlPreview;
        a.download = link.download || `Relatorio_MultiOS_${Date.now()}.pdf`;
        document.body.appendChild(a); a.click(); a.remove();
        return false;
    } catch (e) {
        console.error('Falha ao preparar download da pré-visualização:', e);
        registrarErroApp('baixarPreviewPDF', e);
        mostrarToast('Não foi possível preparar o PDF para download.', true);
        return false;
    } finally {
        link.classList.remove('opacity-60', 'pointer-events-none');
        link.textContent = textoOriginal || 'Download';
    }
}

async function preVisualizarPDF() {
    const btn = document.getElementById('btnPreview'); if (btn.disabled) return;
    try {
        btn.disabled = true;
        if (!dependenciasPdfDisponiveis(true)) throw new Error('Bibliotecas de pré-visualização indisponíveis. Verifique a ligação ou o cache offline.');
        if (!await protegerRascunhoAtualAntesDeValidar()) throw new Error('Não foi possível proteger o rascunho antes da pré-visualização.');
        const bytesPdf = await construirPDFBytes(atualizarProgressoPDF);
        const primeiraOs = document.querySelector('.os-bloco'); let pOs = 'Rascunho', pCliente = 'Cliente';
        if(primeiraOs) { const pId = primeiraOs.getAttribute('data-id'); pOs = getVal('osNum', pId).trim() || 'Rascunho'; pCliente = getVal('cliente', pId).trim() || 'Cliente'; }
        document.getElementById('linkPreviewExt').download = `Pre_Visualizacao_${pOs.replace(/[^a-z0-9]/gi, '_')}_${pCliente.replace(/[^a-z0-9]/gi, '_')}.pdf`;
        currentZoom = 1; pdfPreviewPaginaAtual = 1;
        await carregarBytesNoPreview(bytesPdf, false);
        previewPdfSujoPorAssinatura = false;
        const container = document.getElementById('pdfRenderContainer'); if (container) { container.scrollLeft = 0; container.scrollTop = 0; }
        document.getElementById('modalPreviewPDF').classList.remove('hidden');
        document.body.style.overflow = 'hidden';
    } catch (err) {
        console.error(err); registrarErroApp('preVisualizarPDF', err); mostrarToast(err.message || 'Erro ao pre-visualizar.', true); document.getElementById('pdfProgressOverlay').classList.add('hidden');
    } finally { btn.disabled = false; }
}

function fecharPreviewPDF() {
    document.getElementById('modalPreviewPDF').classList.add('hidden'); document.body.style.overflow = ''; assinaturaAbertaPeloPreview = false; liberarCanvasesPreview();
    if (pdfPreviewRenderTask) { try { pdfPreviewRenderTask.cancel(); } catch(_) {} pdfPreviewRenderTask = null; }
    if (pdfPreviewDoc) { try { pdfPreviewDoc.destroy(); } catch(_) {} pdfPreviewDoc = null; }
    if (objUrlPreview) { URL.revokeObjectURL(objUrlPreview); objUrlPreview = null; }
    const link = document.getElementById('linkPreviewExt'); if (link) link.removeAttribute('href');
    pdfPreviewModoEconomico = false; pdfPreviewPaginaAtual = 1; currentZoom = 1; startDist = 0; previewPdfSujoPorAssinatura = false; atualizarControlesPreview();
}

function prepararPdfParaPartilha(blob, nomeFicheiro, pOs, pCliente) {
    if (urlPdfPendentePartilha) {
        try { URL.revokeObjectURL(urlPdfPendentePartilha); } catch (_) {}
    }
    urlPdfPendentePartilha = URL.createObjectURL(blob);
    arquivoPdfPendentePartilha = new File([blob], nomeFicheiro, { type: 'application/pdf' });
    tituloPdfPendentePartilha = `Ordem de Serviço ${pOs || ''}`.trim();
    textoPdfPendentePartilha = `Segue em anexo a Ordem de Serviço ${pOs || ''} referente a ${pCliente || ''}.`.replace(/\s+/g, ' ').trim();
    const nomeEl = document.getElementById('nomePdfPartilha');
    if (nomeEl) nomeEl.textContent = nomeFicheiro;
    const modal = document.getElementById('modalPartilhaPdf');
    if (modal) modal.classList.remove('hidden');
}

async function partilharPdfPendente() {
    const ficheiro = arquivoPdfPendentePartilha;
    if (!ficheiro) { mostrarToast('Gere o PDF novamente antes de partilhar.', true); return false; }
    if (!navigator.share) {
        mostrarToast('Este navegador não oferece partilha nativa de arquivos. Use “Baixar PDF”.', true);
        return false;
    }
    try {
        if (navigator.canShare && !navigator.canShare({ files: [ficheiro] })) {
            mostrarToast('Este navegador não permite partilhar este PDF como arquivo. Use “Baixar PDF”.', true);
            return false;
        }
        await navigator.share({
            title: tituloPdfPendentePartilha || 'Ordem de Serviço',
            text: textoPdfPendentePartilha || 'Segue em anexo a Ordem de Serviço.',
            files: [ficheiro]
        });
        mostrarToast('PDF partilhado!');
        fecharModalPartilhaPdf();
        return true;
    } catch (err) {
        if (err?.name === 'AbortError') return false;
        console.error('Falha ao abrir a partilha nativa do PDF:', err);
        registrarErroApp('partilharPdfPendente', err);
        mostrarToast('Não foi possível abrir a partilha. O PDF continua disponível para baixar.', true);
        return false;
    }
}

function baixarPdfPendente() {
    if (!arquivoPdfPendentePartilha || !urlPdfPendentePartilha) {
        mostrarToast('Gere o PDF novamente antes de baixar.', true); return false;
    }
    const a = document.createElement('a');
    a.href = urlPdfPendentePartilha;
    a.download = arquivoPdfPendentePartilha.name || 'Ordem_de_Servico.pdf';
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    mostrarToast('PDF baixado!');
    return true;
}

function fecharModalPartilhaPdf() {
    const modal = document.getElementById('modalPartilhaPdf');
    if (modal) modal.classList.add('hidden');
}

async function gerarPDFConsolidado() {
    const btn = document.getElementById('btnGerarPdf'); const btnTxt = document.getElementById('btnTxt'); if(btn.disabled) return;
    let salvoOficialmente = false;
    try {
        btn.disabled = true; btnTxt.innerText = "A SALVAR...";
        salvoOficialmente = await salvarDocumento(false);
        // Não cria um segundo fluxo para o técnico: o mesmo botão continua gerando o PDF.
        // Campos obrigatórios e mídias ausentes ainda são bloqueios reais do próprio relatório.
        if (!salvoOficialmente && !validarCamposObrigatorios()) return;
        btnTxt.innerText = "A GERAR PDF...";
        const bytesPdfFinal = await construirPDFBytes(atualizarProgressoPDF);
        const pId = document.querySelector('.os-bloco').getAttribute('data-id'); const pOs = getVal('osNum', pId).trim(); const pCliente = getVal('cliente', pId).trim();
        const nomeFicheiro = `${pOs.replace(/[^a-z0-9]/gi, '_')}_${pCliente.replace(/[^a-z0-9]/gi, '_')}.pdf`;
        const blob = new Blob([bytesPdfFinal], { type: 'application/pdf' });
        prepararPdfParaPartilha(blob, nomeFicheiro, pOs, pCliente);
        if (salvoOficialmente) mostrarToast('PDF pronto para partilhar.');
        else mostrarToast('PDF pronto para partilhar. Há uma pendência de salvamento registrada no Diagnóstico.', true);
    } catch (err) {
        console.error(err); registrarErroApp('gerarPDFConsolidado', err);
        mostrarToast(err.message || 'Erro ao gerar.', true);
        document.getElementById('pdfProgressOverlay').classList.add('hidden');
    } finally {
        btn.disabled = false; btnTxt.innerText = "Gerar PDF & Partilhar";
    }
}
