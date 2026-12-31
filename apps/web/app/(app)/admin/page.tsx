'use client';

import { useState } from 'react';
import { useCan, useMe } from '@/components/shell';
import { Alert, Card, CheckList, DataTable, Disclosure, EditRecord, Form, Loaded, PageHeader, yesNo } from '@/components/ui';
import { api, money, useData, words } from '@/lib/api';

type Option = { value: string; label: string };

function UserEditor({ user, roles, branches, onSaved }: { user: any; roles: Option[]; branches: Option[]; onSaved: () => void }) {
  const [assigned, setRoles] = useState<string[]>(user.roles);
  const [at, setBranches] = useState<string[]>(user.branch_ids);
  const patch = async (body: object) => { await api(`/admin/users/${user.id}`, { method: 'PATCH', body }); onSaved(); };
  return (
    <>
      <Form keep submit="Save user" onSubmit={({ isActive, ...v }) => patch({ ...v, isActive: isActive === 'true', roles: assigned, branchIds: at })} fields={[
        { name: 'fullName', label: 'Full name', required: true, defaultValue: user.full_name },
        { name: 'isActive', label: 'Access', type: 'select', required: true, defaultValue: String(user.is_active), options: yesNo },
        { name: 'employeeCode', label: 'Employee code', defaultValue: user.employee_code },
        { name: 'designation', label: 'Designation', defaultValue: user.designation },
        { name: 'phone', label: 'Phone', defaultValue: user.phone },
        { name: 'temporaryPassword', label: 'New temporary password', type: 'password', help: 'Leave empty to keep the current password.' },
      ]}>
        <CheckList legend="Roles" options={roles} value={assigned} onChange={setRoles} />
        <CheckList legend="Branches" options={branches} value={at} onChange={setBranches} />
        <p className="mt-2 text-xs text-slate-500">Saving signs this user out so the new access applies immediately.</p>
      </Form>
      {user.mfa_enabled && (
        <button className="btn-secondary mt-3" onClick={() => window.confirm(`Reset multi-factor authentication for ${user.full_name}? They must enrol again.`) && patch({ resetMfa: true })}>
          Reset authenticator
        </button>
      )}
    </>
  );
}

export default function Admin() {
  const can = useCan();
  const me = useMe();
  const users = useData<any[]>('/admin/users');
  const roles = useData('/admin/roles');
  const rules = useData<any[]>('/admin/approval-rules');
  const steps = useData<any[]>('/admin/approval-steps');
  const numbering = useData<any[]>('/admin/numbering');
  const branches = useData<any[]>(can('masters:view') ? '/masters/branches' : null);
  const channels = useData<any[]>(can('masters:view') ? '/masters/channels' : null);
  const [error, setError] = useState('');
  const [role, setRole] = useState('');
  const run = (request: Promise<unknown>, reload: () => void) => request.then(() => { setError(''); reload(); }, (e) => setError(e.message));
  const send = async (path: string, method: string, body: unknown, reload: () => void) => { await api(path, { method, body }); reload(); };

  const roleList: any[] = (roles.data as any)?.roles ?? [];
  const roleOptions = roleList.map((r) => ({ value: r.code, label: r.name }));
  const branchOptions = (branches.data ?? []).map((b) => ({ value: b.id, label: b.name }));
  const selectedRole = roleList.find((r) => r.code === role);

  return (
    <>
      <PageHeader title="Administration" />
      {error && <Alert>{error}</Alert>}
      <Card title="Users">
        <Loaded state={users}>
          {(rows) => (
            <DataTable caption="Users" rows={rows} columns={[
              { label: 'Name', value: (u) => u.full_name },
              { label: 'Email', value: (u) => u.email },
              { label: 'Roles', value: (u) => u.roles.map(words).join(', ') },
              { label: 'MFA', value: (u) => (u.mfa_enabled ? 'On' : 'Off') },
              { label: 'Access', value: (u) => (u.is_active ? 'Active' : 'Disabled') },
            ]} />
          )}
        </Loaded>
      </Card>
      {can('admin:create') && (
        <Disclosure label="New user">
          <Form submit="Create user" onSubmit={async ({ role: assigned, branchId, ...v }) =>
            send('/admin/users', 'POST', { ...v, roles: [assigned], branchIds: [branchId] }, users.reload)} fields={[
            { name: 'fullName', label: 'Full name', required: true },
            { name: 'email', label: 'Email', type: 'email', required: true },
            { name: 'temporaryPassword', label: 'Temporary password', type: 'password', required: true, help: 'At least 12 characters. Must be changed at first sign-in.' },
            { name: 'role', label: 'Role', type: 'select', required: true, options: roleOptions },
            { name: 'branchId', label: 'Branch', type: 'select', required: true, options: branchOptions },
          ]} />
        </Disclosure>
      )}
      {can('admin:edit') && (
        <EditRecord label="Edit user" rows={users.data?.filter((u) => u.id !== me.id)} id={(u) => u.id} title={(u) => `${u.full_name} (${u.email})`}
          form={(u) => <UserEditor user={u} roles={roleOptions} branches={branchOptions} onSaved={users.reload} />} />
      )}

      <Card title="Roles and permissions">
        <Loaded state={roles}>
          {(data: any) => (
            <>
              <label className="text-sm font-medium">Role
                <select className="input mb-3 max-w-xs" value={role} onChange={(e) => setRole(e.target.value)}>
                  <option value="">Select…</option>
                  {roleList.map((r) => <option key={r.code} value={r.code}>{r.name} ({r.user_count} users)</option>)}
                </select>
              </label>
              {selectedRole && !selectedRole.is_system && can('admin:delete') && (
                <button className="btn-secondary ml-2" onClick={() => run(api(`/admin/roles/${role}`, { method: 'DELETE' }), () => { setRole(''); roles.reload(); })}>Delete role</button>
              )}
              {me.roles.includes(role) && <p className="mb-2 text-sm text-amber-800">Another administrator must change your own role.</p>}
              {role && (
                <div className="overflow-x-auto">
                  <table className="text-sm">
                    <caption className="sr-only">Permission scope by module and action</caption>
                    <thead><tr><th scope="col" className="p-1 text-left">Module</th>{data.actions.map((a: string) => <th key={a} scope="col" className="p-1">{words(a)}</th>)}</tr></thead>
                    <tbody>
                      {data.modules.map((module: string) => (
                        <tr key={module}>
                          <th scope="row" className="p-1 text-left">{words(module)}</th>
                          {data.actions.map((action: string) => (
                            <td key={action} className="p-1">
                              <select aria-label={`${words(module)} ${action}`} className="rounded border border-slate-300 bg-white p-1"
                                disabled={!can('admin:edit') || me.roles.includes(role)}
                                value={data.permissions.find((p: any) => p.role_code === role && p.module === module && p.action === action)?.scope ?? ''}
                                onChange={(e) => run(api(`/admin/roles/${role}/permissions`, { method: 'PUT', body: { module, action, scope: e.target.value || undefined } }), roles.reload)}>
                                <option value="">—</option><option value="own">Own</option><option value="branch">Branch</option><option value="all">All</option>
                              </select>
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </Loaded>
        {can('admin:create') && (
          <div className="mt-4 border-t border-slate-100 pt-3">
            <Form submit="Create role" onSubmit={({ isPrivileged, ...v }) => send('/admin/roles', 'POST', { ...v, isPrivileged: isPrivileged === 'true' }, roles.reload)} fields={[
              { name: 'code', label: 'New role code', required: true, help: 'Lower-case letters, digits and underscores.' },
              { name: 'name', label: 'Name', required: true },
              { name: 'isPrivileged', label: 'Requires multi-factor authentication', type: 'select', required: true, defaultValue: 'false', options: [{ value: 'false', label: 'No' }, { value: 'true', label: 'Yes' }] },
            ]} />
          </div>
        )}
      </Card>

      <Card title="Sales order approval limits">
        <p className="mb-2 text-sm text-slate-600">A role can only approve orders within its limit. Confirm the values with the client before live use.</p>
        <Loaded state={rules}>
          {(rows) => (
            <DataTable caption="Approval rules" rows={rows} empty="No limits configured, so no order can be approved." columns={[
              { label: 'Role', value: (r) => words(r.role_code) },
              { label: 'Maximum value', value: (r) => r.max_amount ?? 'No ceiling', render: (r) => (r.max_amount === null ? 'No ceiling' : money(r.max_amount)) },
              { label: 'Maximum discount %', value: (r) => r.max_discount_pct, numeric: true },
              { label: 'Action', value: () => '', render: (r) => can('admin:delete') && <button className="btn-secondary" onClick={() => run(api(`/admin/approval-rules/${r.id}`, { method: 'DELETE' }), rules.reload)}>Disable</button> },
            ]} />
          )}
        </Loaded>
        {can('admin:edit') && (
          <div className="mt-3">
            <Form submit="Save limit" onSubmit={(v) => send('/admin/approval-rules', 'PUT', { ...v, docType: 'sales_order' }, rules.reload)} fields={[
              { name: 'roleCode', label: 'Role', type: 'select', required: true, options: roleOptions },
              { name: 'maxAmount', label: 'Maximum order value', help: 'Leave empty for no ceiling.' },
              { name: 'maxDiscountPct', label: 'Maximum discount %', required: true },
            ]} />
          </div>
        )}
      </Card>

      <Card title="Approval steps">
        <p className="mb-2 text-sm text-slate-600">With no steps, one independent approval is required. Each step needs a different person. A threshold of 0 means the step always applies. Changes affect orders submitted afterwards.</p>
        <Loaded state={steps}>
          {(rows) => (
            <DataTable caption="Approval steps" rows={rows} empty="Single approval." columns={[
              { label: 'Step', value: (r) => r.step_no, numeric: true },
              { label: 'Name', value: (r) => r.name },
              { label: 'Role', value: (r) => (r.role_code ? words(r.role_code) : 'Any approver') },
              { label: 'From value', value: (r) => r.min_amount, render: (r) => money(r.min_amount), numeric: true },
              { label: 'From discount %', value: (r) => r.min_discount_pct, numeric: true },
              { label: 'Full limit needed', value: (r) => (r.requires_full_authority ? 'Yes' : 'Final step only') },
              { label: 'Action', value: () => '', render: (r) => can('admin:delete') && <button className="btn-secondary" onClick={() => run(api(`/admin/approval-steps/${r.step_no}`, { method: 'DELETE' }), steps.reload)}>Remove</button> },
            ]} />
          )}
        </Loaded>
        {can('admin:edit') && (
          <div className="mt-3">
            <Form submit="Save step" onSubmit={({ stepNo, requiresFullAuthority, ...v }) =>
              send('/admin/approval-steps', 'PUT', { ...v, stepNo: Number(stepNo), requiresFullAuthority: requiresFullAuthority === 'true' }, steps.reload)} fields={[
              { name: 'stepNo', label: 'Step number (1–9)', type: 'number', required: true },
              { name: 'name', label: 'Step name', required: true },
              { name: 'roleCode', label: 'Decided by role (optional)', type: 'select', options: roleOptions },
              { name: 'minAmount', label: 'Applies from order value' },
              { name: 'minDiscountPct', label: 'Applies from discount %' },
              { name: 'requiresFullAuthority', label: 'Approver needs the full value and discount limit', type: 'select', required: true, defaultValue: 'true', options: [{ value: 'true', label: 'Yes' }, { value: 'false', label: 'Only if it is the final step' }] },
            ]} />
          </div>
        )}
      </Card>

      {can('masters:view') && (
        <>
          <Card title="Branches">
            <Loaded state={branches}>
              {(rows) => <DataTable caption="Branches" rows={rows} columns={[
                { label: 'Code', value: (r) => r.code }, { label: 'Name', value: (r) => r.name },
                { label: 'Status', value: (r) => (r.is_active ? 'Active' : 'Inactive') },
              ]} />}
            </Loaded>
          </Card>
          {can('masters:create') && (
            <Disclosure label="New branch">
              <Form submit="Create branch" onSubmit={(v) => send('/masters/branches', 'POST', v, branches.reload)}
                fields={[{ name: 'code', label: 'Code', required: true }, { name: 'name', label: 'Name', required: true }]} />
            </Disclosure>
          )}
          {can('masters:edit') && (
            <EditRecord label="Edit branch" rows={branches.data} id={(b) => b.id} title={(b) => `${b.code} — ${b.name}`} form={(b) => (
              <Form keep submit="Save branch" onSubmit={({ isActive, name }) => send(`/masters/branches/${b.id}`, 'PATCH', { name, isActive: isActive === 'true' }, branches.reload)} fields={[
                { name: 'name', label: 'Name', required: true, defaultValue: b.name },
                { name: 'isActive', label: 'Status', type: 'select', required: true, defaultValue: String(b.is_active), options: yesNo },
              ]} />
            )} />
          )}
          <Card title="Order channels and price lists">
            <Loaded state={channels}>
              {(rows) => <DataTable caption="Channels" rows={rows} columns={[
                { label: 'Channel', value: (r) => r.name }, { label: 'Price list', value: (r) => words(r.price_list) },
                { label: 'Status', value: (r) => (r.is_active ? 'Active' : 'Inactive') },
              ]} />}
            </Loaded>
          </Card>
          {can('masters:edit') && (
            <EditRecord label="Edit channel" rows={channels.data} id={(c) => c.code} title={(c) => c.name} form={(c) => (
              <Form keep submit="Save channel" onSubmit={({ isActive, ...v }) => send(`/masters/channels/${c.code}`, 'PATCH', { ...v, isActive: isActive === 'true' }, channels.reload)} fields={[
                { name: 'name', label: 'Name', required: true, defaultValue: c.name },
                { name: 'priceList', label: 'Price list', type: 'select', required: true, defaultValue: c.price_list, options: ['retail', 'wholesale', 'dealer'].map((p) => ({ value: p, label: words(p) })) },
                { name: 'isActive', label: 'Status', type: 'select', required: true, defaultValue: String(c.is_active), options: yesNo },
              ]} />
            )} />
          )}
        </>
      )}

      <Card title="Document numbering">
        <Loaded state={numbering}>
          {(rows) => <DataTable caption="Numbering rules" rows={rows} columns={[
            { label: 'Document', value: (r) => words(r.doc_type) }, { label: 'Prefix', value: (r) => r.prefix }, { label: 'Digits', value: (r) => r.padding, numeric: true },
          ]} />}
        </Loaded>
      </Card>
      {can('admin:edit') && (
        <EditRecord label="Edit numbering" rows={numbering.data} id={(n) => n.doc_type} title={(n) => words(n.doc_type)} form={(n) => (
          <Form keep submit="Save numbering" onSubmit={({ prefix, padding }) => send(`/admin/numbering/${n.doc_type}`, 'PUT', { prefix, padding: Number(padding) }, numbering.reload)} fields={[
            { name: 'prefix', label: 'Prefix', required: true, defaultValue: n.prefix },
            { name: 'padding', label: 'Digits', type: 'number', required: true, defaultValue: n.padding },
          ]} />
        )} />
      )}
    </>
  );
}
