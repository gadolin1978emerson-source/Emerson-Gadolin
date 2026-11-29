import React, { useEffect, useState } from 'react';
import { Edit2, Plus, Search, Trash2, Upload } from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import { useAuth } from '../../contexts/AuthContext.tsx';
import { Button, Card, Modal, inputCls, labelCls } from '../ui/Primitives.tsx';

export function RegistriesView({
  initialTab = 'categories',
}: {
  initialTab?: 'categories' | 'contacts' | 'payment_methods';
}) {
  const { notifyToast } = useAuth();
  const [tab, setTab] = useState<'categories' | 'contacts' | 'payment_methods'>(initialTab);

  const [categories, setCategories] = useState<
    Array<{ id: number; name: string; type: string; color: string; subcategories: Array<{ id: number; name: string }> }>
  >([]);
  const [contacts, setContacts] = useState<Array<Record<string, unknown>>>([]);
  const [paymentMethods, setPaymentMethods] = useState<Array<{ id: number; name: string; type: string }>>([]);

  // Category forms
  const [catName, setCatName] = useState('');
  const [catType, setCatType] = useState<'income' | 'expense'>('expense');
  const [catColor, setCatColor] = useState('#142B35');
  const [subNameByCat, setSubNameByCat] = useState<Record<number, string>>({});

  // Contact forms
  const [ctName, setCtName] = useState('');
  const [ctType, setCtType] = useState('both');
  const [ctCpf, setCtCpf] = useState('');
  const [ctCnpj, setCtCnpj] = useState('');
  const [ctEmail, setCtEmail] = useState('');
  const [ctPhone, setCtPhone] = useState('');
  const [ctAddress, setCtAddress] = useState('');
  const [ctNotes, setCtNotes] = useState('');

  // Edit contact modal state
  const [editingContactId, setEditingContactId] = useState<number | null>(null);
  const [editCtName, setEditCtName] = useState('');
  const [editCtType, setEditCtType] = useState('both');
  const [editCtCpf, setEditCtCpf] = useState('');
  const [editCtCnpj, setEditCtCnpj] = useState('');
  const [editCtEmail, setEditCtEmail] = useState('');
  const [editCtPhone, setEditCtPhone] = useState('');
  const [editCtAddress, setEditCtAddress] = useState('');
  const [editCtNotes, setEditCtNotes] = useState('');
  const [savingContactEdit, setSavingContactEdit] = useState(false);

  // Import contacts preview
  const [importModal, setImportModal] = useState(false);
  const [importPreview, setImportPreview] = useState<Array<Record<string, string>>>([]);

  // Payment method form
  const [pmName, setPmName] = useState('');
  const [pmType, setPmType] = useState('other');

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  const load = async () => {
    const [cats, conts, pms] = await Promise.all([
      apiFetch<typeof categories>('/api/categories'),
      apiFetch<typeof contacts>('/api/contacts'),
      apiFetch<typeof paymentMethods>('/api/payment-methods'),
    ]);
    setCategories(cats);
    setContacts(conts);
    setPaymentMethods(pms);
  };

  useEffect(() => {
    void load();
  }, []);

  const handleLookupCnpj = async () => {
    try {
      const res = await apiFetch<{ name: string; email: string; phone: string; address: string }>(
        '/api/contacts/lookup-cnpj',
        { method: 'POST', body: JSON.stringify({ cnpj: ctCnpj }) }
      );
      if (res.name) setCtName(res.name);
      if (res.email) setCtEmail(res.email);
      if (res.phone) setCtPhone(res.phone);
      if (res.address) setCtAddress(res.address);
      notifyToast('Dados preenchidos via CNPJ', res.name, 'success');
    } catch (err) {
      notifyToast('Consulta CNPJ', err instanceof Error ? err.message : 'Indisponível', 'warning');
    }
  };

  const handleEditLookupCnpj = async () => {
    try {
      const res = await apiFetch<{ name: string; email: string; phone: string; address: string }>(
        '/api/contacts/lookup-cnpj',
        { method: 'POST', body: JSON.stringify({ cnpj: editCtCnpj }) }
      );
      if (res.name) setEditCtName(res.name);
      if (res.email) setEditCtEmail(res.email);
      if (res.phone) setEditCtPhone(res.phone);
      if (res.address) setEditCtAddress(res.address);
      notifyToast('Dados preenchidos via CNPJ', res.name, 'success');
    } catch (err) {
      notifyToast('Consulta CNPJ', err instanceof Error ? err.message : 'Indisponível', 'warning');
    }
  };

  const openEditContact = (ct: Record<string, unknown>) => {
    setEditingContactId(Number(ct.id));
    setEditCtName(String(ct.name || ''));
    setEditCtType(String(ct.type || 'both'));
    setEditCtCpf(String(ct.cpf || ''));
    setEditCtCnpj(String(ct.cnpj || ''));
    setEditCtEmail(String(ct.email || ''));
    setEditCtPhone(String(ct.phone || ''));
    setEditCtAddress(String(ct.address || ''));
    setEditCtNotes(String(ct.notes || ''));
  };

  const handleUpdateContact = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingContactId) return;
    setSavingContactEdit(true);
    try {
      await apiFetch(`/api/contacts/${editingContactId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editCtName,
          type: editCtType,
          cpf: editCtCpf || null,
          cnpj: editCtCnpj || null,
          email: editCtEmail || null,
          phone: editCtPhone || null,
          address: editCtAddress || null,
          notes: editCtNotes || null,
        }),
      });
      notifyToast('Contato atualizado', editCtName, 'success');
      setEditingContactId(null);
      void load();
    } catch (err) {
      notifyToast('Validação', err instanceof Error ? err.message : 'Erro ao atualizar contato.', 'error');
    } finally {
      setSavingContactEdit(false);
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    let parsed: Array<Record<string, string>> = [];

    if (ext === 'json') {
      try {
        const arr = JSON.parse(text);
        if (Array.isArray(arr)) {
          parsed = arr.map((x) => ({
            name: String(x.name || x.nome || ''),
            email: String(x.email || ''),
            phone: String(x.phone || x.telefone || ''),
            type: 'both',
          }));
        }
      } catch {
        // invalid json
      }
    } else if (ext === 'vcf') {
      const cards = text.split(/BEGIN:VCARD/i).filter((c) => c.trim());
      parsed = cards.map((card) => {
        const fn = card.match(/FN:(.+)/i)?.[1]?.trim() || '';
        const email = card.match(/EMAIL[^:]*:(.+)/i)?.[1]?.trim() || '';
        const tel = card.match(/TEL[^:]*:(.+)/i)?.[1]?.trim() || '';
        return { name: fn, email, phone: tel, type: 'both' };
      });
    } else {
      const sep = ext === 'tsv' ? '\t' : text.includes(';') ? ';' : ',';
      const lines = text.split(/\r?\n/).filter((l) => l.trim());
      const startIdx = lines[0]?.toLowerCase().includes('nome') || lines[0]?.toLowerCase().includes('name') ? 1 : 0;
      parsed = lines.slice(startIdx).map((line) => {
        const cols = line.split(sep).map((c) => c.trim().replace(/^"|"$/g, ''));
        return {
          name: cols[0] || '',
          email: cols[1] || '',
          phone: cols[2] || '',
          type: 'both',
        };
      });
    }

    const clean = parsed.filter((r) => r.name.length > 0);
    setImportPreview(clean);
    setImportModal(true);
    e.target.value = '';
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-display font-bold text-[#142B35] dark:text-white">
          Cadastros Auxiliares
        </h1>
        <p className="text-xs text-slate-500 mt-0.5">
          Categorias, subcategorias, contatos (clientes e fornecedores) e formas de pagamento
        </p>
      </div>

      <div className="flex items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-800 rounded-lg w-fit">
        {[
          { id: 'categories', label: 'Categorias e Subcategorias' },
          { id: 'contacts', label: 'Contatos' },
          { id: 'payment_methods', label: 'Formas de Pagamento' },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id as typeof tab)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
              tab === t.id
                ? 'bg-white dark:bg-[#19262E] text-[#142B35] dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'categories' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <Card className="p-5 space-y-4 h-fit">
            <h3 className="text-base font-display font-semibold text-[#142B35] dark:text-white">
              Nova Categoria
            </h3>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await apiFetch('/api/categories', {
                  method: 'POST',
                  body: JSON.stringify({ name: catName, type: catType, color: catColor }),
                });
                setCatName('');
                notifyToast('Categoria criada', catName, 'success');
                void load();
              }}
              className="space-y-3"
            >
              <div>
                <label className={labelCls}>Nome da categoria</label>
                <input required value={catName} onChange={(e) => setCatName(e.target.value)} className={inputCls} />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={labelCls}>Tipo</label>
                  <select value={catType} onChange={(e) => setCatType(e.target.value as 'income' | 'expense')} className={inputCls}>
                    <option value="expense">Despesa</option>
                    <option value="income">Receita</option>
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Cor</label>
                  <input type="color" value={catColor} onChange={(e) => setCatColor(e.target.value)} className="w-full h-9 rounded-lg border border-slate-300 cursor-pointer" />
                </div>
              </div>
              <Button type="submit" className="w-full">
                Criar categoria
              </Button>
            </form>
          </Card>

          <div className="lg:col-span-2 grid grid-cols-1 md:grid-cols-2 gap-4">
            {categories.map((c) => (
              <Card key={c.id} className="p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="w-3 h-3 rounded-sm shrink-0" style={{ backgroundColor: c.color }} />
                    <span className="font-semibold text-sm text-[#142B35] dark:text-white">{c.name}</span>
                    <span className="text-[11px] text-slate-400">· {c.type === 'income' ? 'Receita' : 'Despesa'}</span>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      await apiFetch(`/api/categories/${c.id}`, { method: 'DELETE' });
                      void load();
                    }}
                    className="text-rose-500 cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>

                <div className="space-y-1 pl-3 border-l border-slate-200 dark:border-slate-800">
                  {c.subcategories.map((sub) => (
                    <div key={sub.id} className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300">
                      <span>{sub.name}</span>
                      <button
                        type="button"
                        onClick={async () => {
                          await apiFetch(`/api/subcategories/${sub.id}`, { method: 'DELETE' });
                          void load();
                        }}
                        className="text-slate-400 hover:text-rose-500 cursor-pointer"
                      >
                        ×
                      </button>
                    </div>
                  ))}
                  <div className="flex gap-1 pt-1">
                    <input
                      placeholder="Nova subcategoria..."
                      value={subNameByCat[c.id] || ''}
                      onChange={(e) => setSubNameByCat((p) => ({ ...p, [c.id]: e.target.value }))}
                      className={`${inputCls} py-1 text-xs`}
                    />
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={async () => {
                        const val = (subNameByCat[c.id] || '').trim();
                        if (!val) return;
                        await apiFetch('/api/subcategories', {
                          method: 'POST',
                          body: JSON.stringify({ categoryId: c.id, name: val }),
                        });
                        setSubNameByCat((p) => ({ ...p, [c.id]: '' }));
                        void load();
                      }}
                    >
                      +
                    </Button>
                  </div>
                </div>
              </Card>
            ))}
          </div>
        </div>
      )}

      {tab === 'contacts' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <Card className="p-5 space-y-4 h-fit">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-display font-semibold text-[#142B35] dark:text-white">
                Novo Contato
              </h3>
              <label className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg bg-slate-100 dark:bg-slate-800 cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                Importar
                <input type="file" accept=".csv,.tsv,.txt,.vcf,.json" onChange={handleImportFile} className="hidden" />
              </label>
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  await apiFetch('/api/contacts', {
                    method: 'POST',
                    body: JSON.stringify({
                      name: ctName,
                      type: ctType,
                      cpf: ctCpf || null,
                      cnpj: ctCnpj || null,
                      email: ctEmail || null,
                      phone: ctPhone || null,
                      address: ctAddress || null,
                      notes: ctNotes || null,
                    }),
                  });
                  setCtName('');
                  setCtCpf('');
                  setCtCnpj('');
                  setCtEmail('');
                  setCtPhone('');
                  setCtAddress('');
                  setCtNotes('');
                  notifyToast('Contato salvo', ctName, 'success');
                  void load();
                } catch (err) {
                  notifyToast('Validação', err instanceof Error ? err.message : 'Erro ao salvar.', 'error');
                }
              }}
              className="space-y-3"
            >
              <div>
                <label className={labelCls}>CNPJ (com consulta pública)</label>
                <div className="flex gap-2">
                  <input value={ctCnpj} onChange={(e) => setCtCnpj(e.target.value)} placeholder="00.000.000/0000-00" className={inputCls} />
                  <Button type="button" variant="secondary" size="sm" onClick={handleLookupCnpj}>
                    <Search className="w-3.5 h-3.5" />
                    Buscar
                  </Button>
                </div>
              </div>
              <div>
                <label className={labelCls}>Nome / Razão Social</label>
                <input required value={ctName} onChange={(e) => setCtName(e.target.value)} className={inputCls} />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={labelCls}>Tipo</label>
                  <select value={ctType} onChange={(e) => setCtType(e.target.value)} className={inputCls}>
                    <option value="both">Cliente e Fornecedor</option>
                    <option value="client">Cliente</option>
                    <option value="supplier">Fornecedor</option>
                  </select>
                </div>
                <div>
                  <label className={labelCls}>CPF (validado)</label>
                  <input value={ctCpf} onChange={(e) => setCtCpf(e.target.value)} placeholder="000.000.000-00" className={inputCls} />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={labelCls}>E-mail</label>
                  <input type="email" value={ctEmail} onChange={(e) => setCtEmail(e.target.value)} className={inputCls} />
                </div>
                <div>
                  <label className={labelCls}>Telefone</label>
                  <input value={ctPhone} onChange={(e) => setCtPhone(e.target.value)} className={inputCls} />
                </div>
              </div>
              <div>
                <label className={labelCls}>Endereço</label>
                <input value={ctAddress} onChange={(e) => setCtAddress(e.target.value)} className={inputCls} />
              </div>
              <div>
                <label className={labelCls}>Observações</label>
                <textarea rows={2} value={ctNotes} onChange={(e) => setCtNotes(e.target.value)} className={inputCls} />
              </div>
              <Button type="submit" className="w-full">
                Cadastrar contato
              </Button>
            </form>
          </Card>

          <Card className="lg:col-span-2 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-xs text-slate-500">
                    <th className="px-5 py-3 font-medium">Nome</th>
                    <th className="px-5 py-3 font-medium">Tipo</th>
                    <th className="px-5 py-3 font-medium">CPF/CNPJ</th>
                    <th className="px-5 py-3 font-medium">Contato</th>
                    <th className="px-5 py-3 font-medium text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {contacts.map((ct) => (
                    <tr key={String(ct.id)}>
                      <td className="px-5 py-3 font-medium text-[#142B35] dark:text-white">{String(ct.name)}</td>
                      <td className="px-5 py-3 text-xs text-slate-500">
                        {ct.type === 'client' ? 'Cliente' : ct.type === 'supplier' ? 'Fornecedor' : 'Ambos'}
                      </td>
                      <td className="px-5 py-3 text-xs font-mono-tabular text-slate-500">
                        {String(ct.cnpj || ct.cpf || '—')}
                      </td>
                      <td className="px-5 py-3 text-xs text-slate-500">
                        {String(ct.email || ct.phone || '—')}
                      </td>
                      <td className="px-5 py-3 text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditContact(ct)}
                            className="p-1.5 text-slate-500 hover:text-[#142B35] dark:hover:text-white rounded cursor-pointer"
                            title="Editar contato"
                            aria-label="Editar contato"
                          >
                            <Edit2 className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await apiFetch(`/api/contacts/${ct.id}`, { method: 'DELETE' });
                              notifyToast('Contato excluído', String(ct.name), 'default');
                              void load();
                            }}
                            className="p-1.5 text-rose-500 hover:text-rose-600 rounded cursor-pointer"
                            title="Excluir contato"
                            aria-label="Excluir contato"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                  {contacts.length === 0 && (
                    <tr>
                      <td colSpan={5} className="px-5 py-10 text-center text-xs text-slate-400">
                        Nenhum contato cadastrado ainda.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      {tab === 'payment_methods' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <Card className="p-5 space-y-4 h-fit">
            <h3 className="text-base font-display font-semibold text-[#142B35] dark:text-white">
              Nova Forma de Pagamento
            </h3>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await apiFetch('/api/payment-methods', {
                  method: 'POST',
                  body: JSON.stringify({ name: pmName, type: pmType }),
                });
                setPmName('');
                notifyToast('Forma de pagamento criada', undefined, 'success');
                void load();
              }}
              className="space-y-3"
            >
              <div>
                <label className={labelCls}>Nome</label>
                <input required value={pmName} onChange={(e) => setPmName(e.target.value)} className={inputCls} />
              </div>
              <div>
                <label className={labelCls}>Modalidade</label>
                <select value={pmType} onChange={(e) => setPmType(e.target.value)} className={inputCls}>
                  <option value="pix">Pix</option>
                  <option value="cash">Dinheiro</option>
                  <option value="debit">Débito</option>
                  <option value="credit">Crédito</option>
                  <option value="transfer">Transferência</option>
                  <option value="boleto">Boleto</option>
                  <option value="other">Outros</option>
                </select>
              </div>
              <Button type="submit" className="w-full">
                <Plus className="w-4 h-4" />
                Adicionar
              </Button>
            </form>
          </Card>

          <Card className="lg:col-span-2 divide-y divide-slate-100 dark:divide-slate-800">
            {paymentMethods.map((pm) => (
              <div key={pm.id} className="flex items-center justify-between px-5 py-3.5 text-sm">
                <div>
                  <span className="font-medium text-[#142B35] dark:text-white">{pm.name}</span>
                  <span className="text-xs text-slate-400 ml-2">· {pm.type}</span>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await apiFetch(`/api/payment-methods/${pm.id}`, { method: 'DELETE' });
                    void load();
                  }}
                  className="text-rose-500 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </Card>
        </div>
      )}

      <Modal open={importModal} onClose={() => setImportModal(false)} title="Pré-visualização da Importação de Contatos" maxWidth="max-w-2xl">
        <div className="space-y-4">
          <p className="text-xs text-slate-500">
            {importPreview.length} contato(s) identificado(s) no arquivo. Confirme para importar para sua base.
          </p>
          <div className="max-h-64 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-lg">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-left bg-slate-50 dark:bg-slate-800/50">
                  <th className="p-2.5">Nome</th>
                  <th className="p-2.5">E-mail</th>
                  <th className="p-2.5">Telefone</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {importPreview.map((r, i) => (
                  <tr key={i}>
                    <td className="p-2.5 font-medium">{r.name}</td>
                    <td className="p-2.5 text-slate-500">{r.email || '—'}</td>
                    <td className="p-2.5 text-slate-500">{r.phone || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setImportModal(false)}>
              Cancelar
            </Button>
            <Button
              onClick={async () => {
                const res = await apiFetch<{ importedCount: number }>('/api/contacts/import', {
                  method: 'POST',
                  body: JSON.stringify({ contacts: importPreview }),
                });
                notifyToast('Importação concluída', `${res.importedCount} contatos importados.`, 'success');
                setImportModal(false);
                void load();
              }}
            >
              Confirmar importação
            </Button>
          </div>
        </div>
      </Modal>

      <Modal
        open={editingContactId !== null}
        onClose={() => setEditingContactId(null)}
        title="Editar Contato"
        maxWidth="max-w-lg"
      >
        <form onSubmit={handleUpdateContact} className="space-y-3">
          <div>
            <label className={labelCls}>CNPJ (com consulta pública)</label>
            <div className="flex gap-2">
              <input
                value={editCtCnpj}
                onChange={(e) => setEditCtCnpj(e.target.value)}
                placeholder="00.000.000/0000-00"
                className={inputCls}
              />
              <Button type="button" variant="secondary" size="sm" onClick={handleEditLookupCnpj}>
                <Search className="w-3.5 h-3.5" />
                Buscar
              </Button>
            </div>
          </div>
          <div>
            <label className={labelCls}>Nome / Razão Social</label>
            <input required value={editCtName} onChange={(e) => setEditCtName(e.target.value)} className={inputCls} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelCls}>Tipo</label>
              <select value={editCtType} onChange={(e) => setEditCtType(e.target.value)} className={inputCls}>
                <option value="both">Cliente e Fornecedor</option>
                <option value="client">Cliente</option>
                <option value="supplier">Fornecedor</option>
              </select>
            </div>
            <div>
              <label className={labelCls}>CPF (validado)</label>
              <input
                value={editCtCpf}
                onChange={(e) => setEditCtCpf(e.target.value)}
                placeholder="000.000.000-00"
                className={inputCls}
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelCls}>E-mail</label>
              <input type="email" value={editCtEmail} onChange={(e) => setEditCtEmail(e.target.value)} className={inputCls} />
            </div>
            <div>
              <label className={labelCls}>Telefone</label>
              <input value={editCtPhone} onChange={(e) => setEditCtPhone(e.target.value)} className={inputCls} />
            </div>
          </div>
          <div>
            <label className={labelCls}>Endereço</label>
            <input value={editCtAddress} onChange={(e) => setEditCtAddress(e.target.value)} className={inputCls} />
          </div>
          <div>
            <label className={labelCls}>Observações</label>
            <textarea rows={2} value={editCtNotes} onChange={(e) => setEditCtNotes(e.target.value)} className={inputCls} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setEditingContactId(null)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={savingContactEdit}>
              {savingContactEdit ? 'Salvando...' : 'Salvar alterações'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
