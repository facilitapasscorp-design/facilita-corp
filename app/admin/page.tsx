'use client'

import { useState, useEffect } from 'react'
import Image from 'next/image'
import { useRouter } from 'next/navigation'
import { createClient } from '../../lib/supabase'

const ADMIN_EMAIL = 'corp@facilitapass.com.br'

// ── Types ──────────────────────────────────────────────────────────────────
interface Empresa {
  id: string; nome: string; cnpj: string | null
  telefone: string | null; email: string | null; ativa: boolean; created_at: string
}
interface UsuarioEmpresa {
  id: string; user_id: string; empresa_id: string
  nome: string | null; email: string | null; created_at: string
  papel_empresa: 'admin' | 'consultivo'
  empresas?: { nome: string } | null
}
interface Reserva {
  id: string; user_id: string; empresa_id: string | null; localizador: string
  origem: string; destino: string; data_voo: string | null
  passageiro_nome: string | null; valor: number | null; status: string; created_at: string
}
interface InfoUsuario { empresa_id: string; empresa_nome: string; usuario_nome: string }
interface Chamado {
  id: string; user_id: string; reserva_id: string | null; localizador: string | null
  tipo: 'Alteração' | 'Cancelamento' | 'Dúvida' | 'Outro'
  mensagem: string
  status: 'Aberto' | 'Em andamento' | 'Resolvido'
  created_at: string
}
interface PoliticaViagem {
  id?: string; empresa_id: string; ativa: boolean
  limite_valor_nacional: number | null; limite_valor_internacional: number | null
  antecedencia_minima_dias: number | null; familias_permitidas: string[] | null; max_parcelas: number | null
}
interface PoliticaEditForm {
  limite_valor_nacional: string; limite_valor_internacional: string
  antecedencia_minima_dias: string; familias_permitidas: string[]; max_parcelas: string
}

interface Lead {
  id: string; nome_completo: string; empresa: string
  email: string; telefone: string; gasto_mensal: string | null
  status: 'Novo' | 'Em contato' | 'Cliente' | 'Descartado'
  created_at: string
}

interface Passageiro {
  id: string; empresa_id: string; nome: string; sobrenome: string
  cpf: string | null; nascimento: string | null
  email: string | null; telefone: string | null
  tipo: 'ADT' | 'CHD' | 'INF'; created_at: string
}

type Secao = 'empresas' | 'usuarios' | 'reservas' | 'politicas' | 'chamados' | 'contatos' | 'passageiros' | 'bilhetes'

/**
 * Bilhete não voado (crédito residual).
 *
 * Controle 100% manual: nada aqui vem da consolidadora nem da tabela
 * `reservas`. Por isso empresa e passageiro são texto solto, e não relação —
 * o crédito pode ser de uma empresa que nem usa a plataforma.
 */
type Bilhete = {
  id: string
  localizador: string
  passageiro: string
  empresa: string | null
  companhia: string | null
  data_cancelamento: string | null
  prazo_utilizacao: string | null
  valor_residual: number | null
  status: string
  observacao: string | null
  created_at: string
}

// ── Helpers ────────────────────────────────────────────────────────────────
function mascaraCNPJ(v: string) {
  return v.replace(/\D/g, '').slice(0, 14)
    .replace(/(\d{2})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2')
    .replace(/(\d{3})(\d)/, '$1/$2').replace(/(\d{4})(\d{1,2})$/, '$1-$2')
}
function formatData(d: string | null) {
  if (!d) return '—'
  return new Date(d + 'T12:00:00').toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' })
}
function formatValor(v: number | null) {
  if (!v) return '—'
  return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}
/** Dias até o prazo. Negativo quando já venceu, null quando não há prazo. */
function diasAtePrazo(prazo: string | null): number | null {
  if (!prazo) return null
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0)
  const alvo = new Date(prazo + 'T12:00:00'); alvo.setHours(0, 0, 0, 0)
  return Math.round((alvo.getTime() - hoje.getTime()) / 86400000)
}
const BILHETE_VAZIO = {
  localizador: '', passageiro: '', empresa: '', companhia: '',
  data_cancelamento: '', prazo_utilizacao: '', valor_residual: '',
  status: 'A usar', observacao: '',
}
const STATUS_BADGE: Record<string, { bg: string; color: string }> = {
  Ativa:     { bg: '#dcfce7', color: '#16a34a' },
  Emitida:   { bg: '#dbeafe', color: '#1d4ed8' },
  Cancelada: { bg: '#fee2e2', color: '#dc2626' },
  Expirada:  { bg: '#f3f4f6', color: '#6b7280' },
}
const STATUS_CHAMADO_BADGE: Record<Chamado['status'], { bg: string; color: string }> = {
  'Aberto':       { bg: '#fef9c3', color: '#92400e' },
  'Em andamento': { bg: '#dbeafe', color: '#1d4ed8' },
  'Resolvido':    { bg: '#dcfce7', color: '#16a34a' },
}
const CHAMADO_STATUS_OPCOES: Chamado['status'][] = ['Aberto', 'Em andamento', 'Resolvido']

const STATUS_LEAD_BADGE: Record<Lead['status'], { bg: string; color: string }> = {
  'Novo':       { bg: '#fef9c3', color: '#92400e' },
  'Em contato': { bg: '#dbeafe', color: '#1d4ed8' },
  'Cliente':    { bg: '#dcfce7', color: '#16a34a' },
  'Descartado': { bg: '#f3f4f6', color: '#6b7280' },
}
const LEAD_STATUS_OPCOES: Lead['status'][] = ['Novo', 'Em contato', 'Cliente', 'Descartado']

// O formulário do site grava a faixa como código; aqui ela vira texto legível.
const GASTO_LABEL: Record<string, string> = {
  'ate-5k':    'Até R$ 5 mil',
  '5k-20k':    'R$ 5 a 20 mil',
  '20k-50k':   'R$ 20 a 50 mil',
  'acima-50k': 'Acima de R$ 50 mil',
}

const INPUT = 'w-full px-4 py-2.5 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-shadow'

// ── Sidebar icons ──────────────────────────────────────────────────────────
function IconPredio({ cls }: { cls: string }) {
  return (
    <svg className={cls} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
      <path strokeLinecap="round" strokeLinejoin="round"
        d="M3 21h18M4 21V7l8-4 8 4v14M9 21v-5h6v5M9 9h1m4 0h1M9 13h1m4 0h1" />
    </svg>
  )
}
function IconPessoa({ cls }: { cls: string }) {
  return (
    <svg className={cls} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
      <path strokeLinecap="round" strokeLinejoin="round"
        d="M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2M9 11a4 4 0 100-8 4 4 0 000 8zM23 21v-2a4 4 0 00-3-3.87M16 3.13a4 4 0 010 7.75" />
    </svg>
  )
}
function IconPassagem({ cls }: { cls: string }) {
  return (
    <svg className={cls} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
      <path strokeLinecap="round" strokeLinejoin="round"
        d="M15 5v2m0 4v2m0 4v2M5 5a2 2 0 00-2 2v3a2 2 0 110 4v3a2 2 0 002 2h14a2 2 0 002-2v-3a2 2 0 110-4V7a2 2 0 00-2-2H5z" />
    </svg>
  )
}

function IconPolitica({ cls }: { cls: string }) {
  return (
    <svg className={cls} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
      <path strokeLinecap="round" strokeLinejoin="round"
        d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
    </svg>
  )
}

function IconChamado({ cls }: { cls: string }) {
  return (
    <svg className={cls} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
      <path strokeLinecap="round" strokeLinejoin="round"
        d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8-1.163 0-2.274-.196-3.293-.552L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
    </svg>
  )
}

function IconPassageiro({ cls }: { cls: string }) {
  return (
    <svg className={cls} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
      <path strokeLinecap="round" strokeLinejoin="round"
        d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z" />
    </svg>
  )
}

function IconContato({ cls }: { cls: string }) {
  return (
    <svg className={cls} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
      <path strokeLinecap="round" strokeLinejoin="round"
        d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
    </svg>
  )
}

// ── Modal wrapper ──────────────────────────────────────────────────────────
function IconBilhete({ cls }: { cls: string }) {
  return (
    <svg className={cls} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
      <path strokeLinecap="round" strokeLinejoin="round"
        d="M15 5v2m0 4v2m0 4v2M5 5h14a2 2 0 012 2v3a2 2 0 000 4v3a2 2 0 01-2 2H5a2 2 0 01-2-2v-3a2 2 0 000-4V7a2 2 0 012-2z" />
    </svg>
  )
}

function Modal({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'rgba(0,0,0,0.55)', backdropFilter: 'blur(3px)' }}
      onClick={e => { if (e.target === e.currentTarget) onClose() }}
    >
      <div className="bg-white rounded-2xl p-6 w-full max-w-md shadow-2xl">
        {children}
      </div>
    </div>
  )
}

// ── Table wrapper ──────────────────────────────────────────────────────────
function TableHead({ cols }: { cols: string[] }) {
  return (
    <thead>
      <tr className="border-b border-gray-100">
        {cols.map(c => (
          <th key={c} className="text-left py-3 px-4 text-xs font-semibold text-gray-400 uppercase tracking-wide">
            {c}
          </th>
        ))}
      </tr>
    </thead>
  )
}

// ── Main ───────────────────────────────────────────────────────────────────
export default function Admin() {
  const router = useRouter()
  const [secao, setSecao] = useState<Secao>('empresas')
  const [menuAberto, setMenuAberto] = useState(false)
  const [accessToken, setAccessToken] = useState('')

  // Empresas
  const [empresas, setEmpresas] = useState<Empresa[]>([])
  const [modalEmpresa, setModalEmpresa] = useState(false)
  const [novaEmpresa, setNovaEmpresa] = useState({ nome: '', cnpj: '', telefone: '', email: '' })
  const [salvandoEmpresa, setSalvandoEmpresa] = useState(false)
  const [erroEmpresa, setErroEmpresa] = useState('')

  // Usuários
  const [usuarios, setUsuarios] = useState<UsuarioEmpresa[]>([])
  const [modalUsuario, setModalUsuario] = useState(false)
  const [novoUsuario, setNovoUsuario] = useState({ nome: '', email: '', senha: '', empresa_id: '', papel_empresa: 'consultivo' as 'admin' | 'consultivo' })
  const [salvandoUsuario, setSalvandoUsuario] = useState(false)
  const [erroUsuario, setErroUsuario] = useState('')
  const [salvandoPapel, setSalvandoPapel] = useState<string | null>(null)

  // Reservas
  const [reservas, setReservas] = useState<Reserva[]>([])
  const [mapaInfo, setMapaInfo] = useState<Record<string, InfoUsuario>>({})
  const [filtroEmpresa, setFiltroEmpresa] = useState('')
  const [filtroStatus, setFiltroStatus] = useState('')

  const [carregando, setCarregando] = useState(true)

  // Políticas
  const [politicaEdits, setPoliticaEdits] = useState<Record<string, PoliticaEditForm>>({})
  const [salvandoPolitica, setSalvandoPolitica] = useState<string | null>(null)
  const [avisoPolitica, setAvisoPolitica] = useState<Record<string, { ok: boolean; texto: string }>>({})

  // Chamados
  const [chamados, setChamados] = useState<Chamado[]>([])
  const [filtroStatusChamado, setFiltroStatusChamado] = useState('')
  const [salvandoStatusChamado, setSalvandoStatusChamado] = useState<string | null>(null)
  const [leads, setLeads] = useState<Lead[]>([])
  const [passageiros, setPassageiros] = useState<Passageiro[]>([])
  const [filtroEmpresaPassageiro, setFiltroEmpresaPassageiro] = useState('')
  const [confirmandoExclusao, setConfirmandoExclusao] = useState<string | null>(null)
  const [confirmandoEmpresa, setConfirmandoEmpresa] = useState<string | null>(null)
  const [erroExcluirEmpresa, setErroExcluirEmpresa] = useState('')
  const [filtroStatusLead, setFiltroStatusLead] = useState('')
  const [salvandoStatusLead, setSalvandoStatusLead] = useState<string | null>(null)

  // Bilhetes não voados (planilha manual)
  const [bilhetes, setBilhetes] = useState<Bilhete[]>([])
  const [modalBilhete, setModalBilhete] = useState(false)
  const [editandoBilhete, setEditandoBilhete] = useState<string | null>(null)
  const [formBilhete, setFormBilhete] = useState({ ...BILHETE_VAZIO })
  const [salvandoBilhete, setSalvandoBilhete] = useState(false)
  const [erroBilhete, setErroBilhete] = useState('')
  const [confirmandoBilhete, setConfirmandoBilhete] = useState<string | null>(null)
  const [filtroStatusBilhete, setFiltroStatusBilhete] = useState('A usar')

  useEffect(() => {
    const supabase = createClient()
    supabase.auth.getSession().then(async ({ data }) => {
      if (!data.session) { router.replace('/entrar'); return }
      if (data.session.user.email !== ADMIN_EMAIL) { router.replace('/busca'); return }
      setAccessToken(data.session.access_token)
      await carregarTudo(supabase)
      setCarregando(false)
    })
  }, [router])

  async function carregarTudo(supabase: ReturnType<typeof createClient>) {
    const [empRes, usrRes, resRes, polRes, chamRes, leadRes, passRes, bilhRes] = await Promise.all([
      supabase.from('empresas').select('*').order('nome'),
      supabase.from('usuarios_empresas').select('*, empresas(nome)').order('created_at', { ascending: false }),
      supabase.from('reservas').select('*').order('created_at', { ascending: false }),
      supabase.from('politicas_viagem').select('*'),
      supabase.from('chamados').select('*').order('created_at', { ascending: false }),
      supabase.from('leads').select('*').order('created_at', { ascending: false }),
      supabase.from('passageiros').select('*').order('nome'),
      supabase.from('bilhetes_nao_voados').select('*')
        .order('prazo_utilizacao', { ascending: true, nullsFirst: false }),
    ])
    setEmpresas((empRes.data ?? []) as Empresa[])
    setUsuarios((usrRes.data ?? []) as UsuarioEmpresa[])
    setReservas((resRes.data ?? []) as Reserva[])
    setChamados((chamRes.data ?? []) as Chamado[])
    setLeads((leadRes.data ?? []) as Lead[])
    setPassageiros((passRes.data ?? []) as Passageiro[])
    setBilhetes((bilhRes.data ?? []) as Bilhete[])

    const mapa: Record<string, InfoUsuario> = {}
    for (const u of (usrRes.data ?? []) as UsuarioEmpresa[]) {
      mapa[u.user_id] = {
        empresa_id:   u.empresa_id,
        empresa_nome: (u.empresas as { nome: string } | null)?.nome ?? '—',
        usuario_nome: u.nome ?? '—',
      }
    }
    setMapaInfo(mapa)

    const politicas = (polRes.data ?? []) as PoliticaViagem[]
    const edits: Record<string, PoliticaEditForm> = {}
    for (const p of politicas) {
      edits[p.empresa_id] = {
        limite_valor_nacional:      p.limite_valor_nacional      != null ? String(p.limite_valor_nacional)      : '',
        limite_valor_internacional: p.limite_valor_internacional != null ? String(p.limite_valor_internacional) : '',
        antecedencia_minima_dias:   p.antecedencia_minima_dias  != null ? String(p.antecedencia_minima_dias)   : '',
        familias_permitidas:        p.familias_permitidas ?? [],
        max_parcelas:               p.max_parcelas              != null ? String(p.max_parcelas)               : '',
      }
    }
    for (const e of (empRes.data ?? []) as Empresa[]) {
      if (!edits[e.id]) edits[e.id] = { limite_valor_nacional: '', limite_valor_internacional: '', antecedencia_minima_dias: '', familias_permitidas: [], max_parcelas: '' }
    }
    setPoliticaEdits(edits)
  }

  async function salvarEmpresa() {
    if (!novaEmpresa.nome) { setErroEmpresa('Nome é obrigatório.'); return }
    setSalvandoEmpresa(true); setErroEmpresa('')
    const supabase = createClient()
    const { error } = await supabase.from('empresas').insert({
      nome: novaEmpresa.nome,
      cnpj: novaEmpresa.cnpj || null,
      telefone: novaEmpresa.telefone || null,
      email: novaEmpresa.email || null,
    })
    if (error) { setErroEmpresa(error.message) }
    else {
      setModalEmpresa(false)
      setNovaEmpresa({ nome: '', cnpj: '', telefone: '', email: '' })
      const { data } = await supabase.from('empresas').select('*').order('nome')
      setEmpresas((data ?? []) as Empresa[])
    }
    setSalvandoEmpresa(false)
  }

  async function toggleAtiva(empresa: Empresa) {
    const supabase = createClient()
    await supabase.from('empresas').update({ ativa: !empresa.ativa }).eq('id', empresa.id)
    setEmpresas(prev => prev.map(e => e.id === empresa.id ? { ...e, ativa: !e.ativa } : e))
  }

  // Só o dono do sistema chega aqui (a própria página já bloqueia acesso
  // fora do e-mail admin no useEffect de sessão), então promover/rebaixar
  // papel é seguro fazer direto pelo client.
  async function alterarPapel(usuario: UsuarioEmpresa, novoPapel: 'admin' | 'consultivo') {
    setSalvandoPapel(usuario.id)
    const supabase = createClient()
    const { error } = await supabase.from('usuarios_empresas').update({ papel_empresa: novoPapel }).eq('id', usuario.id)
    if (!error) setUsuarios(prev => prev.map(u => u.id === usuario.id ? { ...u, papel_empresa: novoPapel } : u))
    setSalvandoPapel(null)
  }

  async function salvarUsuario() {
    const { nome, email, senha, empresa_id, papel_empresa } = novoUsuario
    if (!nome || !email || !senha || !empresa_id) { setErroUsuario('Preencha todos os campos.'); return }
    setSalvandoUsuario(true); setErroUsuario('')
    const res = await fetch('/api/admin/criar-usuario', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${accessToken}` },
      body: JSON.stringify({ nome, email, senha, empresa_id, papel_empresa }),
    })
    const data = await res.json()
    if (data.erro) { setErroUsuario(data.erro) }
    else {
      setModalUsuario(false)
      setNovoUsuario({ nome: '', email: '', senha: '', empresa_id: '', papel_empresa: 'consultivo' })
      const supabase = createClient()
      const { data: rows } = await supabase.from('usuarios_empresas').select('*, empresas(nome)').order('created_at', { ascending: false })
      setUsuarios((rows ?? []) as UsuarioEmpresa[])
    }
    setSalvandoUsuario(false)
  }

  async function salvarPolitica(empresaId: string) {
    const form = politicaEdits[empresaId]
    if (!form) return
    setSalvandoPolitica(empresaId)
    setAvisoPolitica(a => { const c = { ...a }; delete c[empresaId]; return c })
    const supabase = createClient()
    const { error } = await supabase.from('politicas_viagem').upsert({
      empresa_id:                 empresaId,
      limite_valor_nacional:      form.limite_valor_nacional      ? Number(form.limite_valor_nacional)      : null,
      limite_valor_internacional: form.limite_valor_internacional ? Number(form.limite_valor_internacional) : null,
      antecedencia_minima_dias:   form.antecedencia_minima_dias   ? Number(form.antecedencia_minima_dias)   : null,
      familias_permitidas:        form.familias_permitidas.length > 0 ? form.familias_permitidas : null,
      max_parcelas:               form.max_parcelas               ? Number(form.max_parcelas)               : null,
      ativa: true,
    }, { onConflict: 'empresa_id' })

    // Antes esta gravação era disparada e esquecida: erro nenhum chegava à
    // tela, então uma política que não salvou parecia salva — e só se
    // descobria quando o aviso não aparecia na busca, dias depois.
    if (error) {
      console.error('[POLITICA] falha ao salvar de', empresaId, error.message)
      setAvisoPolitica(a => ({ ...a, [empresaId]: { ok: false, texto: `Não salvou: ${error.message}` } }))
    } else {
      setAvisoPolitica(a => ({ ...a, [empresaId]: { ok: true, texto: 'Política salva.' } }))
    }
    setSalvandoPolitica(null)
  }

  async function mudarStatusChamado(chamado: Chamado, novoStatus: Chamado['status']) {
    setSalvandoStatusChamado(chamado.id)
    const supabase = createClient()
    const { error } = await supabase.from('chamados').update({ status: novoStatus }).eq('id', chamado.id)
    if (!error) setChamados(prev => prev.map(c => c.id === chamado.id ? { ...c, status: novoStatus } : c))
    setSalvandoStatusChamado(null)
  }

  // Quantas reservas cada empresa tem. Reserva antiga pode não ter empresa_id
  // gravado, então o vínculo do usuário serve de segunda via.
  function reservasDaEmpresa(empresaId: string) {
    return reservas.filter(r =>
      r.empresa_id === empresaId || mapaInfo[r.user_id]?.empresa_id === empresaId,
    ).length
  }

  async function excluirEmpresa(empresa: Empresa) {
    setErroExcluirEmpresa('')
    const supabase = createClient()
    const { error } = await supabase.from('empresas').delete().eq('id', empresa.id)
    if (error) {
      // A reserva referencia a empresa sem cascata: o banco recusa apagar
      // quem tem histórico de compra. É proteção, não defeito.
      setErroExcluirEmpresa(
        /foreign key|violates/i.test(error.message)
          ? `${empresa.nome} tem viagens registradas e não pode ser excluída. Use Desativar para tirá-la de operação sem perder o histórico.`
          : `Não conseguimos excluir agora: ${error.message}`,
      )
      setConfirmandoEmpresa(null)
      return
    }
    setEmpresas(prev => prev.filter(x => x.id !== empresa.id))
    setUsuarios(prev => prev.filter(u => u.empresa_id !== empresa.id))
    setPassageiros(prev => prev.filter(x => x.empresa_id !== empresa.id))
    setConfirmandoEmpresa(null)
  }

  async function excluirPassageiro(id: string) {
    const supabase = createClient()
    const { error } = await supabase.from('passageiros').delete().eq('id', id)
    if (!error) setPassageiros(prev => prev.filter(p => p.id !== id))
    setConfirmandoExclusao(null)
  }

  // O chamado guarda quem abriu, mas o telefone mora no cadastro da empresa.
  function telefoneDaEmpresa(empresaId: string | undefined) {
    if (!empresaId) return null
    return empresas.find(e => e.id === empresaId)?.telefone ?? null
  }

  async function mudarStatusLead(lead: Lead, novoStatus: Lead['status']) {
    setSalvandoStatusLead(lead.id)
    const supabase = createClient()
    const { error } = await supabase.from('leads').update({ status: novoStatus }).eq('id', lead.id)
    if (!error) setLeads(prev => prev.map(l => l.id === lead.id ? { ...l, status: novoStatus } : l))
    setSalvandoStatusLead(null)
  }

  // ── Bilhetes não voados ──────────────────────────────────────────────
  function abrirNovoBilhete() {
    setEditandoBilhete(null); setFormBilhete({ ...BILHETE_VAZIO })
    setErroBilhete(''); setModalBilhete(true)
  }

  function abrirEditarBilhete(b: Bilhete) {
    setEditandoBilhete(b.id)
    setFormBilhete({
      localizador:       b.localizador ?? '',
      passageiro:        b.passageiro ?? '',
      empresa:           b.empresa ?? '',
      companhia:         b.companhia ?? '',
      data_cancelamento: b.data_cancelamento ?? '',
      prazo_utilizacao:  b.prazo_utilizacao ?? '',
      valor_residual:    b.valor_residual != null ? String(b.valor_residual) : '',
      status:            b.status ?? 'A usar',
      observacao:        b.observacao ?? '',
    })
    setErroBilhete(''); setModalBilhete(true)
  }

  async function salvarBilhete() {
    if (!formBilhete.localizador.trim() || !formBilhete.passageiro.trim()) {
      setErroBilhete('Localizador e passageiro são obrigatórios.'); return
    }
    setSalvandoBilhete(true); setErroBilhete('')
    // Campo vazio vira null, não string vazia: data vazia quebraria o tipo
    // `date` do Postgres, e '' num select viraria uma opção inválida.
    const dados = {
      localizador:       formBilhete.localizador.trim().toUpperCase(),
      passageiro:        formBilhete.passageiro.trim(),
      empresa:           formBilhete.empresa.trim() || null,
      companhia:         formBilhete.companhia || null,
      data_cancelamento: formBilhete.data_cancelamento || null,
      prazo_utilizacao:  formBilhete.prazo_utilizacao || null,
      valor_residual:    formBilhete.valor_residual ? Number(formBilhete.valor_residual) : null,
      status:            formBilhete.status,
      observacao:        formBilhete.observacao.trim() || null,
    }
    const supabase = createClient()
    if (editandoBilhete) {
      const { data, error } = await supabase.from('bilhetes_nao_voados')
        .update(dados).eq('id', editandoBilhete).select().single()
      setSalvandoBilhete(false)
      if (error) { setErroBilhete(error.message); return }
      setBilhetes(prev => prev.map(b => b.id === editandoBilhete ? (data as Bilhete) : b))
    } else {
      const { data, error } = await supabase.from('bilhetes_nao_voados')
        .insert(dados).select().single()
      setSalvandoBilhete(false)
      if (error) { setErroBilhete(error.message); return }
      setBilhetes(prev => [...prev, data as Bilhete])
    }
    setModalBilhete(false); setEditandoBilhete(null)
  }

  async function excluirBilhete(id: string) {
    const { error } = await createClient().from('bilhetes_nao_voados').delete().eq('id', id)
    setConfirmandoBilhete(null)
    if (!error) setBilhetes(prev => prev.filter(b => b.id !== id))
  }

  const bilhetesFiltrados = bilhetes
    .filter(b => !filtroStatusBilhete || b.status === filtroStatusBilhete)
    .sort((a, b) => {
      // Sem prazo vai pro fim: não dá pra cobrar o que não tem data.
      if (!a.prazo_utilizacao) return 1
      if (!b.prazo_utilizacao) return -1
      return a.prazo_utilizacao.localeCompare(b.prazo_utilizacao)
    })

  const totalResidual = bilhetesFiltrados.reduce((s, b) => s + (b.valor_residual ?? 0), 0)

  // Reservas filtradas
  const reservasFiltradas = reservas.filter(r => {
    const info = mapaInfo[r.user_id]
    if (filtroEmpresa && info?.empresa_id !== filtroEmpresa) return false
    if (filtroStatus && r.status !== filtroStatus) return false
    return true
  })

  // Chamados filtrados
  const chamadosFiltrados = chamados.filter(c => {
    if (filtroStatusChamado && c.status !== filtroStatusChamado) return false
    return true
  })
  const chamadosAbertos = chamados.filter(c => c.status === 'Aberto').length

  // Contatos do site
  const leadsFiltrados = leads.filter(l => !filtroStatusLead || l.status === filtroStatusLead)
  const leadsNovos = leads.filter(l => l.status === 'Novo').length

  // Passageiros filtrados
  const passageirosFiltrados = passageiros.filter(
    p => !filtroEmpresaPassageiro || p.empresa_id === filtroEmpresaPassageiro,
  )

  // Alerta do menu: crédito ainda por usar que vence nos próximos 60 dias,
  // ou que já venceu sem ninguém ter marcado.
  const bilhetesAlerta = bilhetes.filter(b => {
    if (b.status !== 'A usar') return false
    const d = diasAtePrazo(b.prazo_utilizacao)
    return d !== null && d <= 60
  }).length

  const navItems: { id: Secao; label: string; icon: (active: boolean) => React.ReactNode; badge?: number }[] = [
    { id: 'empresas',  label: 'Empresas',  icon: a => <IconPredio   cls={`w-5 h-5 ${a ? 'text-white' : 'text-white/50'}`} /> },
    { id: 'usuarios',  label: 'Usuários',  icon: a => <IconPessoa   cls={`w-5 h-5 ${a ? 'text-white' : 'text-white/50'}`} /> },
    { id: 'reservas',  label: 'Reservas',  icon: a => <IconPassagem cls={`w-5 h-5 ${a ? 'text-white' : 'text-white/50'}`} /> },
    { id: 'politicas', label: 'Políticas', icon: a => <IconPolitica cls={`w-5 h-5 ${a ? 'text-white' : 'text-white/50'}`} /> },
    { id: 'chamados',  label: 'Chamados',  icon: a => <IconChamado  cls={`w-5 h-5 ${a ? 'text-white' : 'text-white/50'}`} />, badge: chamadosAbertos },
    { id: 'contatos',  label: 'Contatos',  icon: a => <IconContato  cls={`w-5 h-5 ${a ? 'text-white' : 'text-white/50'}`} />, badge: leadsNovos },
    { id: 'passageiros', label: 'Passageiros', icon: a => <IconPassageiro cls={`w-5 h-5 ${a ? 'text-white' : 'text-white/50'}`} /> },
    { id: 'bilhetes',  label: 'Não voados', icon: a => <IconBilhete cls={`w-5 h-5 ${a ? 'text-white' : 'text-white/50'}`} />, badge: bilhetesAlerta },
  ]

  if (carregando) {
    return (
      <div className="min-h-screen flex items-center justify-center" style={{ backgroundColor: '#18283A' }}>
        <p className="text-white/40 text-sm">Carregando painel...</p>
      </div>
    )
  }

  return (
    <div className="min-h-screen flex flex-col" style={{ backgroundColor: '#18283A' }}>
      {/* Header */}
      <div
        className="px-4 sm:px-8 py-4 flex items-center justify-between shrink-0"
        style={{ borderBottom: '1px solid rgba(255,255,255,0.08)' }}
      >
        <div className="flex items-center gap-3">
          {/* Hamburger (mobile only) */}
          <button
            className="sm:hidden w-8 h-8 flex flex-col items-center justify-center gap-1.5"
            onClick={() => setMenuAberto(v => !v)}
            aria-label="Menu"
          >
            <span className="w-5 h-0.5 bg-white/70 rounded" />
            <span className="w-5 h-0.5 bg-white/70 rounded" />
            <span className="w-5 h-0.5 bg-white/70 rounded" />
          </button>
          <button type="button" onClick={() => router.push('/busca')} aria-label="Ir para a busca"
            className="cursor-pointer transition-opacity hover:opacity-85">
            <Image src="/logo-header.png" alt="Facilita Pass" width={145} height={32} className="h-8 w-auto" style={{ objectFit: 'contain' }} />
          </button>
        </div>
        <button
          onClick={async () => { await createClient().auth.signOut(); router.replace('/entrar') }}
          className="text-sm transition-colors"
          style={{ color: 'rgba(255,255,255,0.45)' }}
          onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.color = '#fff' }}
          onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.color = 'rgba(255,255,255,0.45)' }}
        >
          Sair
        </button>
      </div>

      <div className="flex flex-1 overflow-hidden relative">
        {/* Mobile overlay */}
        {menuAberto && (
          <div
            className="sm:hidden fixed inset-0 z-40 bg-black/50"
            onClick={() => setMenuAberto(false)}
          />
        )}

        {/* Sidebar — hidden on mobile unless menuAberto */}
        <aside
          className={`${menuAberto ? 'translate-x-0' : '-translate-x-full'} sm:translate-x-0 fixed sm:static z-50 sm:z-auto top-0 sm:top-auto left-0 sm:left-auto h-full sm:h-auto w-52 shrink-0 flex flex-col py-6 px-3 gap-1 transition-transform duration-200`}
          style={{ backgroundColor: '#18283A', borderRight: '1px solid rgba(255,255,255,0.06)' }}
        >
          {navItems.map(item => {
            const active = secao === item.id
            return (
              <button
                key={item.id}
                onClick={() => { setSecao(item.id); setMenuAberto(false) }}
                className="flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-medium text-left transition-colors"
                style={{
                  backgroundColor: active ? 'rgba(255,255,255,0.12)' : 'transparent',
                  color: active ? '#fff' : 'rgba(255,255,255,0.5)',
                }}
                onMouseEnter={e => { if (!active) (e.currentTarget as HTMLButtonElement).style.backgroundColor = 'rgba(255,255,255,0.06)' }}
                onMouseLeave={e => { if (!active) (e.currentTarget as HTMLButtonElement).style.backgroundColor = 'transparent' }}
              >
                {item.icon(active)}
                <span className="flex-1">{item.label}</span>
                {!!item.badge && (
                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full text-white" style={{ backgroundColor: '#dc2626' }}>
                    {item.badge}
                  </span>
                )}
              </button>
            )
          })}
        </aside>

        {/* Conteúdo */}
        <main className="flex-1 overflow-auto p-4 sm:p-6">

          {/* ── EMPRESAS ─────────────────────────────────────────── */}
          {secao === 'empresas' && (
            <div className="bg-white rounded-2xl shadow-xl overflow-hidden">
              <div className="flex items-center justify-between px-6 py-5 border-b border-gray-100">
                <h2 className="text-lg font-bold text-gray-900">Empresas</h2>
                <button
                  onClick={() => { setErroEmpresa(''); setModalEmpresa(true) }}
                  className="px-5 py-2 rounded-xl text-sm font-semibold text-white hover:opacity-80 transition-opacity"
                  style={{ backgroundColor: '#18283A' }}
                >
                  + Nova empresa
                </button>
              </div>

              {erroExcluirEmpresa && (
                <div className="px-6 py-3 border-b border-gray-100" style={{ backgroundColor: '#FEF3F2' }}>
                  <p className="text-sm" style={{ color: '#B42318' }}>{erroExcluirEmpresa}</p>
                </div>
              )}

              {empresas.length === 0 ? (
                <div className="py-16 text-center text-gray-400 text-sm">Nenhuma empresa cadastrada.</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full">
                    <TableHead cols={['Nome', 'CNPJ', 'Telefone', 'E-mail', 'Status', '']} />
                    <tbody className="divide-y divide-gray-50">
                      {empresas.map(e => (
                        <tr key={e.id} className="hover:bg-gray-50 transition-colors">
                          <td className="py-3.5 px-4 text-sm font-semibold text-gray-900">{e.nome}</td>
                          <td className="py-3.5 px-4 text-sm text-gray-500 font-mono">{e.cnpj ?? '—'}</td>
                          <td className="py-3.5 px-4 text-sm text-gray-500">{e.telefone ?? '—'}</td>
                          <td className="py-3.5 px-4 text-sm text-gray-500">{e.email ?? '—'}</td>
                          <td className="py-3.5 px-4">
                            <span
                              className="text-xs font-semibold px-2.5 py-1 rounded-full"
                              style={e.ativa
                                ? { backgroundColor: '#dcfce7', color: '#16a34a' }
                                : { backgroundColor: '#f3f4f6', color: '#6b7280' }}
                            >
                              {e.ativa ? 'Ativa' : 'Inativa'}
                            </span>
                          </td>
                          <td className="py-3.5 px-4 whitespace-nowrap">
                            {confirmandoEmpresa === e.id ? (
                              <span className="inline-flex items-center gap-2">
                                <span className="text-xs text-gray-500">
                                  Excluir {e.nome}? Some junto: usuários vinculados, política e passageiros salvos.
                                </span>
                                <button
                                  onClick={() => excluirEmpresa(e)}
                                  className="text-xs font-semibold px-2.5 py-1 rounded-lg text-white"
                                  style={{ backgroundColor: '#dc2626' }}
                                >
                                  Excluir
                                </button>
                                <button
                                  onClick={() => setConfirmandoEmpresa(null)}
                                  className="text-xs font-semibold px-2.5 py-1 rounded-lg border border-gray-200 text-gray-600"
                                >
                                  Cancelar
                                </button>
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-4">
                                <button
                                  onClick={() => toggleAtiva(e)}
                                  className="text-xs font-medium underline transition-colors"
                                  style={{ color: e.ativa ? '#dc2626' : '#16a34a' }}
                                >
                                  {e.ativa ? 'Desativar' : 'Ativar'}
                                </button>
                                {reservasDaEmpresa(e.id) === 0 ? (
                                  <button
                                    onClick={() => { setErroExcluirEmpresa(''); setConfirmandoEmpresa(e.id) }}
                                    className="text-xs font-medium text-gray-400 hover:text-red-600 transition-colors"
                                  >
                                    Excluir
                                  </button>
                                ) : (
                                  <span
                                    className="text-xs text-gray-300"
                                    title="Empresa com viagens registradas não pode ser excluída. Use Desativar."
                                  >
                                    {reservasDaEmpresa(e.id)} {reservasDaEmpresa(e.id) === 1 ? 'viagem' : 'viagens'}
                                  </span>
                                )}
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* ── USUÁRIOS ─────────────────────────────────────────── */}
          {secao === 'usuarios' && (
            <div className="bg-white rounded-2xl shadow-xl overflow-hidden">
              <div className="flex items-center justify-between px-6 py-5 border-b border-gray-100">
                <h2 className="text-lg font-bold text-gray-900">Usuários</h2>
                <button
                  onClick={() => { setErroUsuario(''); setModalUsuario(true) }}
                  className="px-5 py-2 rounded-xl text-sm font-semibold text-white hover:opacity-80 transition-opacity"
                  style={{ backgroundColor: '#18283A' }}
                >
                  + Novo usuário
                </button>
              </div>

              {usuarios.length === 0 ? (
                <div className="py-16 text-center text-gray-400 text-sm">Nenhum usuário cadastrado.</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full">
                    <TableHead cols={['Nome', 'E-mail', 'Empresa', 'Papel', 'Cadastrado em']} />
                    <tbody className="divide-y divide-gray-50">
                      {usuarios.map(u => (
                        <tr key={u.id} className="hover:bg-gray-50 transition-colors">
                          <td className="py-3.5 px-4 text-sm font-semibold text-gray-900">{u.nome ?? '—'}</td>
                          <td className="py-3.5 px-4 text-sm text-gray-500">{u.email ?? '—'}</td>
                          <td className="py-3.5 px-4 text-sm text-gray-700">
                            {(u.empresas as { nome: string } | null)?.nome ?? '—'}
                          </td>
                          <td className="py-3.5 px-4 text-sm">
                            <select
                              value={u.papel_empresa}
                              disabled={salvandoPapel === u.id}
                              onChange={e => alterarPapel(u, e.target.value as 'admin' | 'consultivo')}
                              className="px-2 py-1 border border-gray-200 rounded-lg text-xs font-medium bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-50"
                            >
                              <option value="admin">Admin</option>
                              <option value="consultivo">Consultivo</option>
                            </select>
                          </td>
                          <td className="py-3.5 px-4 text-sm text-gray-400">{formatData(u.created_at)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* ── RESERVAS ─────────────────────────────────────────── */}
          {secao === 'reservas' && (
            <div className="bg-white rounded-2xl shadow-xl overflow-hidden">
              <div className="flex items-center justify-between px-6 py-5 border-b border-gray-100 flex-wrap gap-3">
                <h2 className="text-lg font-bold text-gray-900">Reservas</h2>
                <div className="flex items-center gap-3 flex-wrap">
                  <select
                    value={filtroEmpresa}
                    onChange={e => setFiltroEmpresa(e.target.value)}
                    className="px-3 py-2 border border-gray-200 rounded-lg text-sm text-gray-700 focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
                  >
                    <option value="">Todas as empresas</option>
                    {empresas.map(e => (
                      <option key={e.id} value={e.id}>{e.nome}</option>
                    ))}
                  </select>
                  <select
                    value={filtroStatus}
                    onChange={e => setFiltroStatus(e.target.value)}
                    className="px-3 py-2 border border-gray-200 rounded-lg text-sm text-gray-700 focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
                  >
                    <option value="">Todos os status</option>
                    {['Ativa', 'Emitida', 'Cancelada', 'Expirada'].map(s => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="px-6 py-2 bg-gray-50 border-b border-gray-100 text-xs text-gray-400">
                {reservasFiltradas.length} {reservasFiltradas.length === 1 ? 'reserva' : 'reservas'}
              </div>

              {reservasFiltradas.length === 0 ? (
                <div className="py-16 text-center text-gray-400 text-sm">Nenhuma reserva encontrada.</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full">
                    <TableHead cols={['Localizador', 'Empresa', 'Passageiro', 'Rota', 'Data', 'Valor', 'Status']} />
                    <tbody className="divide-y divide-gray-50">
                      {reservasFiltradas.map(r => {
                        const info = mapaInfo[r.user_id]
                        const st = STATUS_BADGE[r.status] ?? STATUS_BADGE.Expirada
                        return (
                          <tr key={r.id} className="hover:bg-gray-50 transition-colors">
                            <td className="py-3.5 px-4 text-sm font-bold text-gray-900 font-mono tracking-wider">
                              {r.localizador}
                            </td>
                            <td className="py-3.5 px-4 text-sm text-gray-700">{info?.empresa_nome ?? '—'}</td>
                            <td className="py-3.5 px-4 text-sm text-gray-700">
                              {r.passageiro_nome ?? info?.usuario_nome ?? '—'}
                            </td>
                            <td className="py-3.5 px-4 text-sm font-medium text-gray-900">
                              {r.origem} → {r.destino}
                            </td>
                            <td className="py-3.5 px-4 text-sm text-gray-500">{formatData(r.data_voo)}</td>
                            <td className="py-3.5 px-4 text-sm font-semibold text-gray-900">{formatValor(r.valor)}</td>
                            <td className="py-3.5 px-4">
                              <span
                                className="text-xs font-semibold px-2.5 py-1 rounded-full"
                                style={{ backgroundColor: st.bg, color: st.color }}
                              >
                                {r.status}
                              </span>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* ── POLÍTICAS ────────────────────────────────────────── */}
          {secao === 'politicas' && (
            <div className="bg-white rounded-2xl shadow-xl overflow-hidden">
              <div className="px-6 py-5 border-b border-gray-100">
                <h2 className="text-lg font-bold text-gray-900">Políticas de Viagem</h2>
                <p className="text-sm text-gray-500 mt-1">Configure os limites e regras de viagem por empresa.</p>
              </div>
              {empresas.length === 0 ? (
                <div className="py-16 text-center text-gray-400 text-sm">Nenhuma empresa cadastrada.</div>
              ) : (
                <div className="divide-y divide-gray-100">
                  {empresas.map(empresa => {
                    const form = politicaEdits[empresa.id] ?? { limite_valor_nacional: '', limite_valor_internacional: '', antecedencia_minima_dias: '', familias_permitidas: [], max_parcelas: '' }
                    const salvando = salvandoPolitica === empresa.id
                    return (
                      <div key={empresa.id} className="px-6 py-6">
                        <div className="flex items-center gap-3 mb-4">
                          <h3 className="text-sm font-bold text-gray-900">{empresa.nome}</h3>
                          {!empresa.ativa && <span className="text-xs text-gray-400 bg-gray-100 px-2 py-0.5 rounded-full">Inativa</span>}
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                          <div>
                            <label className="text-xs font-medium text-gray-600 block mb-1.5">Limite nacional (R$)</label>
                            <input type="number" min="0" placeholder="Ex: 1500" value={form.limite_valor_nacional}
                              onChange={e => setPoliticaEdits(p => ({ ...p, [empresa.id]: { ...form, limite_valor_nacional: e.target.value } }))}
                              className={INPUT} />
                          </div>
                          <div>
                            <label className="text-xs font-medium text-gray-600 block mb-1.5">Limite internacional (R$)</label>
                            <input type="number" min="0" placeholder="Ex: 5000" value={form.limite_valor_internacional}
                              onChange={e => setPoliticaEdits(p => ({ ...p, [empresa.id]: { ...form, limite_valor_internacional: e.target.value } }))}
                              className={INPUT} />
                          </div>
                          <div>
                            <label className="text-xs font-medium text-gray-600 block mb-1.5">Antecedência mínima (dias)</label>
                            <input type="number" min="0" placeholder="Ex: 7" value={form.antecedencia_minima_dias}
                              onChange={e => setPoliticaEdits(p => ({ ...p, [empresa.id]: { ...form, antecedencia_minima_dias: e.target.value } }))}
                              className={INPUT} />
                          </div>
                          <div>
                            <label className="text-xs font-medium text-gray-600 block mb-1.5">Máximo de parcelas</label>
                            <input type="number" min="1" max="12" placeholder="Ex: 6" value={form.max_parcelas}
                              onChange={e => setPoliticaEdits(p => ({ ...p, [empresa.id]: { ...form, max_parcelas: e.target.value } }))}
                              className={INPUT} />
                          </div>
                          <div className="sm:col-span-2">
                            <label className="text-xs font-medium text-gray-600 block mb-2">Famílias tarifárias permitidas</label>
                            <div className="flex flex-wrap gap-4">
                              {([['Light', 'Light'], ['Standard', 'Standard/Classic'], ['Plus', 'Plus/Full']] as const).map(([val, label]) => (
                                <label key={val} className="flex items-center gap-2 cursor-pointer select-none">
                                  <input type="checkbox"
                                    checked={form.familias_permitidas.includes(val)}
                                    onChange={e => {
                                      const novo = e.target.checked
                                        ? [...form.familias_permitidas, val]
                                        : form.familias_permitidas.filter(x => x !== val)
                                      setPoliticaEdits(p => ({ ...p, [empresa.id]: { ...form, familias_permitidas: novo } }))
                                    }}
                                    className="w-4 h-4 rounded border-gray-300 accent-blue-600" />
                                  <span className="text-sm text-gray-700">{label}</span>
                                </label>
                              ))}
                            </div>
                          </div>
                        </div>
                        <div className="mt-5 flex justify-end items-center gap-3">
                          {avisoPolitica[empresa.id] && (
                            <span className="text-sm font-medium"
                              style={{ color: avisoPolitica[empresa.id].ok ? '#0ca30c' : '#d03b3b' }}>
                              {avisoPolitica[empresa.id].ok ? '✓ ' : '⚠ '}{avisoPolitica[empresa.id].texto}
                            </span>
                          )}
                          <button onClick={() => salvarPolitica(empresa.id)} disabled={salvando}
                            className="px-5 py-2 rounded-xl text-sm font-semibold text-white hover:opacity-80 transition-opacity disabled:opacity-50"
                            style={{ backgroundColor: '#18283A' }}>
                            {salvando ? 'Salvando...' : 'Salvar política'}
                          </button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          )}

          {/* ── CHAMADOS ─────────────────────────────────────────── */}
          {secao === 'chamados' && (
            <div className="bg-white rounded-2xl shadow-xl overflow-hidden">
              <div className="flex items-center justify-between px-6 py-5 border-b border-gray-100 flex-wrap gap-3">
                <h2 className="text-lg font-bold text-gray-900">Chamados</h2>
                <select
                  value={filtroStatusChamado}
                  onChange={e => setFiltroStatusChamado(e.target.value)}
                  className="px-3 py-2 border border-gray-200 rounded-lg text-sm text-gray-700 focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
                >
                  <option value="">Todos os status</option>
                  {CHAMADO_STATUS_OPCOES.map(s => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
              </div>

              <div className="px-6 py-2 bg-gray-50 border-b border-gray-100 text-xs text-gray-400">
                {chamadosFiltrados.length} {chamadosFiltrados.length === 1 ? 'chamado' : 'chamados'}
              </div>

              {chamadosFiltrados.length === 0 ? (
                <div className="py-16 text-center text-gray-400 text-sm">Nenhum chamado encontrado.</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full">
                    <TableHead cols={['Data', 'Empresa', 'Usuário', 'Contato', 'Localizador', 'Tipo', 'Mensagem', 'Status']} />
                    <tbody className="divide-y divide-gray-50">
                      {chamadosFiltrados.map(c => {
                        const info = mapaInfo[c.user_id]
                        const st = STATUS_CHAMADO_BADGE[c.status]
                        const salvando = salvandoStatusChamado === c.id
                        return (
                          <tr key={c.id} className="hover:bg-gray-50 transition-colors align-top">
                            <td className="py-3.5 px-4 text-sm text-gray-500 whitespace-nowrap">{formatData(c.created_at)}</td>
                            <td className="py-3.5 px-4 text-sm text-gray-700 whitespace-nowrap">{info?.empresa_nome ?? '—'}</td>
                            <td className="py-3.5 px-4 text-sm text-gray-700 whitespace-nowrap">{info?.usuario_nome ?? '—'}</td>
                            <td className="py-3.5 px-4 text-sm whitespace-nowrap">
                              {telefoneDaEmpresa(info?.empresa_id) ? (
                                <a
                                  href={`https://wa.me/55${telefoneDaEmpresa(info?.empresa_id)!.replace(/\D/g, '')}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-green-700 hover:underline"
                                >
                                  {telefoneDaEmpresa(info?.empresa_id)}
                                </a>
                              ) : (
                                <span className="text-gray-300">—</span>
                              )}
                            </td>
                            <td className="py-3.5 px-4 text-sm font-bold text-gray-900 font-mono tracking-wider whitespace-nowrap">
                              {c.localizador ?? '—'}
                            </td>
                            <td className="py-3.5 px-4 text-sm text-gray-700 whitespace-nowrap">{c.tipo}</td>
                            <td className="py-3.5 px-4 text-sm text-gray-600 max-w-xs">{c.mensagem}</td>
                            <td className="py-3.5 px-4">
                              <div className="flex items-center gap-2">
                                <span
                                  className="text-xs font-semibold px-2.5 py-1 rounded-full whitespace-nowrap"
                                  style={{ backgroundColor: st.bg, color: st.color }}
                                >
                                  {c.status}
                                </span>
                                <select
                                  value={c.status}
                                  disabled={salvando}
                                  onChange={e => mudarStatusChamado(c, e.target.value as Chamado['status'])}
                                  className="text-xs border border-gray-200 rounded-lg px-2 py-1 text-gray-600 focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white disabled:opacity-50"
                                >
                                  {CHAMADO_STATUS_OPCOES.map(s => (
                                    <option key={s} value={s}>{s}</option>
                                  ))}
                                </select>
                              </div>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* ── CONTATOS DO SITE ─────────────────────────────────── */}
          {secao === 'contatos' && (
            <div className="bg-white rounded-2xl shadow-xl overflow-hidden">
              <div className="flex items-center justify-between px-6 py-5 border-b border-gray-100 flex-wrap gap-3">
                <div>
                  <h2 className="text-lg font-bold text-gray-900">Contatos do site</h2>
                  <p className="text-sm text-gray-500 mt-0.5">
                    Quem preencheu o formulário em corp.facilitapass.com.br
                  </p>
                </div>
                <select
                  value={filtroStatusLead}
                  onChange={e => setFiltroStatusLead(e.target.value)}
                  className="px-3 py-2 border border-gray-200 rounded-lg text-sm text-gray-700 focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
                >
                  <option value="">Todos os status</option>
                  {LEAD_STATUS_OPCOES.map(s => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
              </div>

              <div className="px-6 py-2 bg-gray-50 border-b border-gray-100 text-xs text-gray-400">
                {leadsFiltrados.length} {leadsFiltrados.length === 1 ? 'contato' : 'contatos'}
              </div>

              {leadsFiltrados.length === 0 ? (
                <div className="py-16 text-center text-gray-400 text-sm">
                  Nenhum contato ainda.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full">
                    <TableHead cols={['Data', 'Nome', 'Empresa', 'E-mail', 'Telefone', 'Gasto mensal', 'Status']} />
                    <tbody className="divide-y divide-gray-50">
                      {leadsFiltrados.map(l => {
                        const st = STATUS_LEAD_BADGE[l.status] ?? STATUS_LEAD_BADGE['Novo']
                        const salvando = salvandoStatusLead === l.id
                        return (
                          <tr key={l.id} className="hover:bg-gray-50 transition-colors">
                            <td className="py-3.5 px-4 text-sm text-gray-500 whitespace-nowrap">
                              {new Date(l.created_at).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' })}
                            </td>
                            <td className="py-3.5 px-4 text-sm font-semibold text-gray-900 whitespace-nowrap">{l.nome_completo}</td>
                            <td className="py-3.5 px-4 text-sm text-gray-700 whitespace-nowrap">{l.empresa}</td>
                            <td className="py-3.5 px-4 text-sm whitespace-nowrap">
                              <a href={`mailto:${l.email}`} className="text-blue-700 hover:underline">{l.email}</a>
                            </td>
                            <td className="py-3.5 px-4 text-sm whitespace-nowrap">
                              <a
                                href={`https://wa.me/55${l.telefone.replace(/\D/g, '')}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-green-700 hover:underline"
                              >
                                {l.telefone}
                              </a>
                            </td>
                            <td className="py-3.5 px-4 text-sm text-gray-600 whitespace-nowrap">
                              {l.gasto_mensal ? (GASTO_LABEL[l.gasto_mensal] ?? l.gasto_mensal) : '—'}
                            </td>
                            <td className="py-3.5 px-4">
                              <div className="flex items-center gap-2">
                                <span
                                  className="text-xs font-semibold px-2.5 py-1 rounded-full whitespace-nowrap"
                                  style={{ backgroundColor: st.bg, color: st.color }}
                                >
                                  {l.status}
                                </span>
                                <select
                                  value={l.status}
                                  disabled={salvando}
                                  onChange={e => mudarStatusLead(l, e.target.value as Lead['status'])}
                                  className="text-xs border border-gray-200 rounded-lg px-2 py-1 text-gray-600 focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white disabled:opacity-50"
                                >
                                  {LEAD_STATUS_OPCOES.map(s => (
                                    <option key={s} value={s}>{s}</option>
                                  ))}
                                </select>
                              </div>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* ── PASSAGEIROS ──────────────────────────────────────── */}
          {secao === 'bilhetes' && (
            <div className="bg-white rounded-2xl shadow-xl overflow-hidden">
              <div className="flex items-center justify-between px-6 py-5 border-b border-gray-100 flex-wrap gap-3">
                <div>
                  <h2 className="text-lg font-bold text-gray-900">Bilhetes não voados</h2>
                  <p className="text-sm text-gray-500 mt-0.5">
                    Controle manual do crédito residual. Nada vem da consolidadora, tudo é digitado aqui.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <select
                    value={filtroStatusBilhete}
                    onChange={e => setFiltroStatusBilhete(e.target.value)}
                    className="px-3 py-2 border border-gray-200 rounded-lg text-sm text-gray-700 focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
                  >
                    <option value="">Todos</option>
                    <option value="A usar">A usar</option>
                    <option value="Utilizado">Utilizado</option>
                    <option value="Vencido">Vencido</option>
                  </select>
                  <button onClick={abrirNovoBilhete}
                    className="px-4 py-2 rounded-lg text-sm font-semibold text-white hover:opacity-80 transition-opacity"
                    style={{ backgroundColor: '#18283A' }}>
                    + Novo bilhete
                  </button>
                </div>
              </div>

              <div className="px-6 py-2 bg-gray-50 border-b border-gray-100 text-xs text-gray-400 flex items-center justify-between flex-wrap gap-2">
                <span>
                  {bilhetesFiltrados.length} {bilhetesFiltrados.length === 1 ? 'bilhete' : 'bilhetes'}
                  {bilhetesAlerta > 0 && (
                    <span className="ml-2 text-amber-600 font-semibold">
                      {bilhetesAlerta} vencendo ou vencido
                    </span>
                  )}
                </span>
                <span>Residual somado: <b className="text-gray-600">{formatValor(totalResidual)}</b></span>
              </div>

              {bilhetesFiltrados.length === 0 ? (
                <div className="py-16 text-center text-gray-400 text-sm">
                  Nenhum bilhete cadastrado. Clique em Novo bilhete para começar.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full">
                    <TableHead cols={['Localizador', 'Passageiro', 'Empresa', 'Cia', 'Cancelamento', 'Prazo', 'Residual', 'Status', '']} />
                    <tbody className="divide-y divide-gray-50">
                      {bilhetesFiltrados.map(b => {
                        const dias = diasAtePrazo(b.prazo_utilizacao)
                        // A cor só faz sentido no que ainda está por usar.
                        const alerta = b.status === 'A usar' && dias !== null
                        const vencido = alerta && dias! < 0
                        const perto   = alerta && dias! >= 0 && dias! <= 60
                        const fundo = vencido ? 'bg-red-50 hover:bg-red-100'
                                    : perto   ? 'bg-amber-50 hover:bg-amber-100'
                                    : 'hover:bg-gray-50'
                        const corPrazo = vencido ? 'text-red-600 font-semibold'
                                       : perto   ? 'text-amber-700 font-semibold'
                                       : 'text-gray-500'
                        return (
                          <tr key={b.id} className={`${fundo} transition-colors`}>
                            <td className="py-3.5 px-4 text-sm font-mono font-semibold text-gray-900 whitespace-nowrap">{b.localizador}</td>
                            <td className="py-3.5 px-4 text-sm text-gray-700 whitespace-nowrap">{b.passageiro}</td>
                            <td className="py-3.5 px-4 text-sm text-gray-700 whitespace-nowrap">{b.empresa || '—'}</td>
                            <td className="py-3.5 px-4 text-sm text-gray-600 whitespace-nowrap">{b.companhia || '—'}</td>
                            <td className="py-3.5 px-4 text-sm text-gray-500 whitespace-nowrap">{formatData(b.data_cancelamento)}</td>
                            <td className={`py-3.5 px-4 text-sm whitespace-nowrap ${corPrazo}`}>{formatData(b.prazo_utilizacao)}</td>
                            <td className="py-3.5 px-4 text-sm text-gray-900 font-semibold whitespace-nowrap">{formatValor(b.valor_residual)}</td>
                            <td className="py-3.5 px-4 whitespace-nowrap">
                              <span className="text-xs font-semibold px-2.5 py-1 rounded-full"
                                style={
                                  b.status === 'Utilizado' ? { backgroundColor: '#dcfce7', color: '#16a34a' }
                                  : b.status === 'Vencido'  ? { backgroundColor: '#fee2e2', color: '#dc2626' }
                                  : { backgroundColor: '#dbeafe', color: '#2563eb' }
                                }>
                                {b.status}
                              </span>
                            </td>
                            <td className="py-3.5 px-4 text-right whitespace-nowrap">
                              {confirmandoBilhete === b.id ? (
                                <span className="inline-flex items-center gap-2">
                                  <span className="text-xs text-gray-500">Excluir?</span>
                                  <button onClick={() => excluirBilhete(b.id)}
                                    className="text-xs font-semibold px-2.5 py-1 rounded-lg text-white"
                                    style={{ backgroundColor: '#dc2626' }}>
                                    Sim
                                  </button>
                                  <button onClick={() => setConfirmandoBilhete(null)}
                                    className="text-xs font-semibold px-2.5 py-1 rounded-lg border border-gray-200 text-gray-600">
                                    Não
                                  </button>
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-3">
                                  <button onClick={() => abrirEditarBilhete(b)}
                                    className="text-xs font-semibold text-gray-600 hover:text-gray-900">
                                    Editar
                                  </button>
                                  <button onClick={() => setConfirmandoBilhete(b.id)}
                                    className="text-xs font-semibold text-red-500 hover:text-red-700">
                                    Excluir
                                  </button>
                                </span>
                              )}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                  {bilhetesFiltrados.some(b => b.observacao) && (
                    <div className="px-6 py-4 border-t border-gray-100 space-y-2">
                      {bilhetesFiltrados.filter(b => b.observacao).map(b => (
                        <p key={b.id} className="text-xs text-gray-500">
                          <b className="font-mono text-gray-700">{b.localizador}</b> · {b.observacao}
                        </p>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {secao === 'passageiros' && (
            <div className="bg-white rounded-2xl shadow-xl overflow-hidden">
              <div className="flex items-center justify-between px-6 py-5 border-b border-gray-100 flex-wrap gap-3">
                <div>
                  <h2 className="text-lg font-bold text-gray-900">Passageiros</h2>
                  <p className="text-sm text-gray-500 mt-0.5">
                    Base da agência. Cada empresa só enxerga os seus; aqui você vê todos.
                  </p>
                </div>
                <select
                  value={filtroEmpresaPassageiro}
                  onChange={e => setFiltroEmpresaPassageiro(e.target.value)}
                  className="px-3 py-2 border border-gray-200 rounded-lg text-sm text-gray-700 focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
                >
                  <option value="">Todas as empresas</option>
                  {empresas.map(e => (
                    <option key={e.id} value={e.id}>{e.nome}</option>
                  ))}
                </select>
              </div>

              <div className="px-6 py-2 bg-gray-50 border-b border-gray-100 text-xs text-gray-400">
                {passageirosFiltrados.length} {passageirosFiltrados.length === 1 ? 'passageiro' : 'passageiros'}
              </div>

              {passageirosFiltrados.length === 0 ? (
                <div className="py-16 text-center text-gray-400 text-sm">
                  Nenhum passageiro salvo ainda. Eles são guardados sozinhos a cada reserva.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full">
                    <TableHead cols={['Nome', 'Empresa', 'CPF', 'Nascimento', 'Tipo', 'Contato', '']} />
                    <tbody className="divide-y divide-gray-50">
                      {passageirosFiltrados.map(p => {
                        const empresa = empresas.find(e => e.id === p.empresa_id)
                        const rotuloTipo = p.tipo === 'ADT' ? 'Adulto' : p.tipo === 'CHD' ? 'Criança' : 'Bebê'
                        return (
                          <tr key={p.id} className="hover:bg-gray-50 transition-colors">
                            <td className="py-3.5 px-4 text-sm font-semibold text-gray-900 whitespace-nowrap">
                              {p.nome} {p.sobrenome}
                            </td>
                            <td className="py-3.5 px-4 text-sm text-gray-700 whitespace-nowrap">{empresa?.nome ?? '—'}</td>
                            <td className="py-3.5 px-4 text-sm text-gray-500 font-mono whitespace-nowrap">{p.cpf ?? '—'}</td>
                            <td className="py-3.5 px-4 text-sm text-gray-500 whitespace-nowrap">{formatData(p.nascimento)}</td>
                            <td className="py-3.5 px-4 text-sm text-gray-600 whitespace-nowrap">{rotuloTipo}</td>
                            <td className="py-3.5 px-4 text-sm text-gray-500 whitespace-nowrap">{p.email ?? p.telefone ?? '—'}</td>
                            <td className="py-3.5 px-4 text-right whitespace-nowrap">
                              {confirmandoExclusao === p.id ? (
                                <span className="inline-flex items-center gap-2">
                                  <span className="text-xs text-gray-500">Excluir?</span>
                                  <button
                                    onClick={() => excluirPassageiro(p.id)}
                                    className="text-xs font-semibold px-2.5 py-1 rounded-lg text-white"
                                    style={{ backgroundColor: '#dc2626' }}
                                  >
                                    Sim
                                  </button>
                                  <button
                                    onClick={() => setConfirmandoExclusao(null)}
                                    className="text-xs font-semibold px-2.5 py-1 rounded-lg border border-gray-200 text-gray-600"
                                  >
                                    Não
                                  </button>
                                </span>
                              ) : (
                                <button
                                  onClick={() => setConfirmandoExclusao(p.id)}
                                  className="text-xs font-semibold text-gray-400 hover:text-red-600 transition-colors"
                                >
                                  Excluir
                                </button>
                              )}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

        </main>
      </div>

      {/* ── Modal nova empresa ─────────────────────────────────────── */}
      {modalEmpresa && (
        <Modal onClose={() => setModalEmpresa(false)}>
          <h3 className="text-lg font-bold text-gray-900 mb-1">Nova empresa</h3>
          <p className="text-sm text-gray-500 mb-5">Preencha os dados da empresa.</p>
          <div className="space-y-3">
            <div>
              <label className="text-sm font-medium text-gray-700 block mb-1.5">Nome da empresa *</label>
              <input type="text" placeholder="Empresa LTDA" value={novaEmpresa.nome}
                onChange={e => setNovaEmpresa(p => ({ ...p, nome: e.target.value }))}
                className={INPUT} />
            </div>
            <div>
              <label className="text-sm font-medium text-gray-700 block mb-1.5">CNPJ</label>
              <input type="text" placeholder="00.000.000/0000-00" value={novaEmpresa.cnpj}
                onChange={e => setNovaEmpresa(p => ({ ...p, cnpj: mascaraCNPJ(e.target.value) }))}
                className={INPUT} />
            </div>
            <div>
              <label className="text-sm font-medium text-gray-700 block mb-1.5">Telefone</label>
              <input type="text" placeholder="(11) 99999-9999" value={novaEmpresa.telefone}
                onChange={e => setNovaEmpresa(p => ({ ...p, telefone: e.target.value }))}
                className={INPUT} />
            </div>
            <div>
              <label className="text-sm font-medium text-gray-700 block mb-1.5">E-mail</label>
              <input type="email" placeholder="contato@empresa.com" value={novaEmpresa.email}
                onChange={e => setNovaEmpresa(p => ({ ...p, email: e.target.value }))}
                className={INPUT} />
            </div>

            {erroEmpresa && <p className="text-red-500 text-sm">{erroEmpresa}</p>}

            <div className="flex gap-3 pt-2">
              <button onClick={() => setModalEmpresa(false)}
                className="flex-1 py-2.5 rounded-xl text-sm font-medium text-gray-600 border border-gray-200 hover:bg-gray-50 transition-colors">
                Cancelar
              </button>
              <button onClick={salvarEmpresa} disabled={salvandoEmpresa}
                className="flex-1 py-2.5 rounded-xl text-sm font-semibold text-white hover:opacity-80 transition-opacity disabled:opacity-50"
                style={{ backgroundColor: '#18283A' }}>
                {salvandoEmpresa ? 'Salvando...' : 'Cadastrar'}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* ── Modal novo usuário ─────────────────────────────────────── */}
      {modalUsuario && (
        <Modal onClose={() => setModalUsuario(false)}>
          <h3 className="text-lg font-bold text-gray-900 mb-1">Novo usuário</h3>
          <p className="text-sm text-gray-500 mb-5">O usuário receberá acesso ao sistema.</p>
          <div className="space-y-3">
            <div>
              <label className="text-sm font-medium text-gray-700 block mb-1.5">Nome completo *</label>
              <input type="text" placeholder="João Silva" value={novoUsuario.nome}
                onChange={e => setNovoUsuario(p => ({ ...p, nome: e.target.value }))}
                className={INPUT} />
            </div>
            <div>
              <label className="text-sm font-medium text-gray-700 block mb-1.5">E-mail *</label>
              <input type="email" placeholder="joao@empresa.com" value={novoUsuario.email}
                onChange={e => setNovoUsuario(p => ({ ...p, email: e.target.value }))}
                className={INPUT} />
            </div>
            <div>
              <label className="text-sm font-medium text-gray-700 block mb-1.5">Senha temporária *</label>
              <input type="text" placeholder="Mínimo 6 caracteres" value={novoUsuario.senha}
                onChange={e => setNovoUsuario(p => ({ ...p, senha: e.target.value }))}
                className={INPUT} />
            </div>
            <div>
              <label className="text-sm font-medium text-gray-700 block mb-1.5">Empresa *</label>
              <select value={novoUsuario.empresa_id}
                onChange={e => setNovoUsuario(p => ({ ...p, empresa_id: e.target.value }))}
                className={`${INPUT} bg-white`}>
                <option value="">Selecionar empresa</option>
                {empresas.filter(e => e.ativa).map(e => (
                  <option key={e.id} value={e.id}>{e.nome}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-sm font-medium text-gray-700 block mb-1.5">Papel *</label>
              <select value={novoUsuario.papel_empresa}
                onChange={e => setNovoUsuario(p => ({ ...p, papel_empresa: e.target.value as 'admin' | 'consultivo' }))}
                className={`${INPUT} bg-white`}>
                <option value="consultivo">Consultivo</option>
                <option value="admin">Admin da empresa</option>
              </select>
            </div>

            {erroUsuario && <p className="text-red-500 text-sm">{erroUsuario}</p>}

            <div className="flex gap-3 pt-2">
              <button onClick={() => setModalUsuario(false)}
                className="flex-1 py-2.5 rounded-xl text-sm font-medium text-gray-600 border border-gray-200 hover:bg-gray-50 transition-colors">
                Cancelar
              </button>
              <button onClick={salvarUsuario} disabled={salvandoUsuario}
                className="flex-1 py-2.5 rounded-xl text-sm font-semibold text-white hover:opacity-80 transition-opacity disabled:opacity-50"
                style={{ backgroundColor: '#18283A' }}>
                {salvandoUsuario ? 'Criando...' : 'Criar usuário'}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {modalBilhete && (
        <Modal onClose={() => { setModalBilhete(false); setEditandoBilhete(null) }}>
          <h3 className="text-lg font-bold text-gray-900 mb-1">
            {editandoBilhete ? 'Editar bilhete' : 'Novo bilhete não voado'}
          </h3>
          <p className="text-sm text-gray-500 mb-5">
            Preenchimento manual. Nada é buscado na consolidadora.
          </p>
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-sm font-medium text-gray-700 block mb-1.5">Localizador *</label>
                <input type="text" placeholder="ABC123" value={formBilhete.localizador}
                  onChange={e => setFormBilhete(p => ({ ...p, localizador: e.target.value.toUpperCase() }))}
                  className={INPUT} />
              </div>
              <div>
                <label className="text-sm font-medium text-gray-700 block mb-1.5">Companhia</label>
                <select value={formBilhete.companhia}
                  onChange={e => setFormBilhete(p => ({ ...p, companhia: e.target.value }))}
                  className={INPUT}>
                  <option value="">Selecione</option>
                  <option value="Azul">Azul</option>
                  <option value="Gol">Gol</option>
                  <option value="Latam">Latam</option>
                  <option value="Outra">Outra</option>
                </select>
              </div>
            </div>
            <div>
              <label className="text-sm font-medium text-gray-700 block mb-1.5">Passageiro *</label>
              <input type="text" placeholder="Nome completo" value={formBilhete.passageiro}
                onChange={e => setFormBilhete(p => ({ ...p, passageiro: e.target.value }))}
                className={INPUT} />
            </div>
            <div>
              <label className="text-sm font-medium text-gray-700 block mb-1.5">Empresa</label>
              <input type="text" placeholder="Nome da empresa" value={formBilhete.empresa}
                onChange={e => setFormBilhete(p => ({ ...p, empresa: e.target.value }))}
                className={INPUT} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-sm font-medium text-gray-700 block mb-1.5">Data do cancelamento</label>
                <input type="date" value={formBilhete.data_cancelamento}
                  onChange={e => setFormBilhete(p => ({ ...p, data_cancelamento: e.target.value }))}
                  className={INPUT} />
              </div>
              <div>
                <label className="text-sm font-medium text-gray-700 block mb-1.5">Prazo para usar</label>
                <input type="date" value={formBilhete.prazo_utilizacao}
                  onChange={e => setFormBilhete(p => ({ ...p, prazo_utilizacao: e.target.value }))}
                  className={INPUT} />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-sm font-medium text-gray-700 block mb-1.5">Valor do residual</label>
                <input type="number" step="0.01" min="0" placeholder="0,00" value={formBilhete.valor_residual}
                  onChange={e => setFormBilhete(p => ({ ...p, valor_residual: e.target.value }))}
                  className={INPUT} />
              </div>
              <div>
                <label className="text-sm font-medium text-gray-700 block mb-1.5">Status</label>
                <select value={formBilhete.status}
                  onChange={e => setFormBilhete(p => ({ ...p, status: e.target.value }))}
                  className={INPUT}>
                  <option value="A usar">A usar</option>
                  <option value="Utilizado">Utilizado</option>
                  <option value="Vencido">Vencido</option>
                </select>
              </div>
            </div>
            <div>
              <label className="text-sm font-medium text-gray-700 block mb-1.5">Observação</label>
              <textarea rows={3} placeholder="Multa, condição de uso, o que a companhia falou..."
                value={formBilhete.observacao}
                onChange={e => setFormBilhete(p => ({ ...p, observacao: e.target.value }))}
                className={INPUT} />
            </div>
            {erroBilhete && <p className="text-sm text-red-500">{erroBilhete}</p>}
            <div className="flex gap-3 pt-2">
              <button onClick={() => { setModalBilhete(false); setEditandoBilhete(null) }}
                className="flex-1 py-2.5 rounded-xl text-sm font-semibold border border-gray-200 text-gray-600 hover:bg-gray-50 transition-colors">
                Cancelar
              </button>
              <button onClick={salvarBilhete} disabled={salvandoBilhete}
                className="flex-1 py-2.5 rounded-xl text-sm font-semibold text-white hover:opacity-80 transition-opacity disabled:opacity-50"
                style={{ backgroundColor: '#18283A' }}>
                {salvandoBilhete ? 'Salvando...' : editandoBilhete ? 'Salvar alterações' : 'Adicionar'}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}
