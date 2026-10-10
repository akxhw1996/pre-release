import { useEffect, useState } from 'react';
import {
  Button, Form, Input, InputNumber, Modal, Popconfirm, Select, Space, Table, Tag, Upload, message,
} from 'antd';
import { UploadOutlined, DeleteOutlined, SearchOutlined, PlayCircleOutlined, FileTextOutlined } from '@ant-design/icons';
import { Typography } from 'antd';
import type { DefaultOptionType } from 'antd/es/select';
import { useSearchParams } from 'react-router-dom';
import api, { BVersion, Execution, Item, Release, TestCase } from '../api';
import { useService } from '../serviceContext';

const reviewColor: Record<string, string> = { pending: 'processing', approved: 'success', rejected: 'error' };
const reviewText: Record<string, string> = { pending: '待评审', approved: '评审通过', rejected: '评审驳回' };
const execColor: Record<string, string> = { not_executed: 'default', running: 'processing', passed: 'success', failed: 'error' };
const execText: Record<string, string> = { not_executed: '未执行', running: '执行中', passed: '通过', failed: '未通过' };

export default function Items({ type, title }: { type: 'demand' | 'bug'; title: string }) {
  const { current: currentService, currentRelease } = useService();
  const [list, setList] = useState<Item[]>([]);
  const [releases, setReleases] = useState<Release[]>([]);
  const [loading, setLoading] = useState(false);
  const [createModal, setCreateModal] = useState(false);
  // 每行展开后缓存的用例：itemId -> TestCase[]
  const [casesByItem, setCasesByItem] = useState<Record<number, TestCase[]>>({});
  // 受控展开行：当前展开的单据 id；列表刷新后据此为仍展开的行重新拉取用例
  const [expandedIds, setExpandedIds] = useState<number[]>([]);
  // 评审弹窗：正在评审的用例及其内容
  const [reviewCase, setReviewCase] = useState<{ tc: TestCase; itemId: number; content: string } | null>(null);
  const [form] = Form.useForm();
  const [filterForm] = Form.useForm();

  // 执行弹窗：正在执行的单据（null=关闭）
  const [execTarget, setExecTarget] = useState<Item | null>(null);
  const [execForm] = Form.useForm();
  const [execSubmitting, setExecSubmitting] = useState(false);
  // 报告弹窗：正在查看报告的用例
  const [reportCase, setReportCase] = useState<{ tc: TestCase; itemId: number } | null>(null);

  const codeLabel = type === 'demand' ? '需求单号' : '问题单号';

  // URL 查询参数（转测信息页点单号跳转 ?code=XXX）：作为初始筛选条件
  const [searchParams, setSearchParams] = useSearchParams();
  const urlCode = searchParams.get('code') ?? undefined;

  // 筛选条件 + 分页状态；filters 变化时回到第 1 页
  const [filters, setFilters] = useState<{ code?: string; description?: string; iteration_id?: number; b_version_id?: number }>(() => (urlCode ? { code: urlCode } : {}));
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [total, setTotal] = useState(0);

  // 首次挂载时把 URL 带来的单号回填进筛选表单，保持输入框与实际筛选一致
  useEffect(() => { if (urlCode) filterForm.setFieldsValue({ code: urlCode }); }, []);
  // 用户手动清空 URL 中的 code 时（浏览器回退等），同步取消筛选
  useEffect(() => {
    if (!urlCode) setFilters((f) => (f.code ? { ...f, code: undefined } : f));
  }, [urlCode]);

  const load = async () => {
    if (!currentService) { setList([]); setTotal(0); return; }
    setLoading(true);
    try {
      const { data } = await api.get('/items', {
        params: { type, service_id: currentService.id, page, page_size: pageSize, ...filters },
      });
      setList(data.rows);
      setTotal(data.total);
      setReleases((await api.get('/releases')).data);
    } finally { setLoading(false); }
  };
  useEffect(() => { load(); setCasesByItem({}); }, [type, currentService?.id, page, pageSize, filters]);
  // 列表刷新后（查询/翻页/增删改），仍处于展开状态的行需要重新拉取用例
  useEffect(() => { expandedIds.forEach((id) => loadCases(id)); }, [list]);

  // 拉取某单据的用例列表（展开子表用）
  const loadCases = async (itemId: number) => {
    const rows = (await api.get(`/items/${itemId}/test-cases`)).data as TestCase[];
    setCasesByItem((m) => ({ ...m, [itemId]: rows }));
    return rows;
  };

  const create = async (v: any) => {
    await api.post('/items', {
      type, code: v.code, description: v.description,
      service_id: currentService!.id, release_id: currentRelease!.id,
      iteration_id: v.iteration_id, b_version_id: v.b_version_id,
    });
    message.success('创建成功');
    setCreateModal(false); form.resetFields();
    // 重置为当前版本，便于连续创建
    form.setFieldsValue({ release_id: currentRelease?.id, iteration_id: undefined, b_version_id: undefined });
    load();
  };

  // 删除单据：其下用例及执行记录由服务端级联删除
  const deleteItem = async (item: Item) => {
    await api.delete(`/items/${item.id}`);
    message.success(type === 'demand' ? '需求已删除（其下用例一并删除）' : '问题单已删除（其下用例一并删除）');
    load();
  };

  // 上传用例（支持多选：Upload multiple 会对每个文件调用一次 beforeUpload）
  const uploadCase = async (file: File, itemId: number) => {
    const fd = new FormData();
    fd.append('file', file);
    await api.post(`/items/${itemId}/test-cases`, fd);
    await loadCases(itemId);
  };

  // 编辑弹窗（Modal，风格与版本管理一致）：表单直接可编辑
  const [editAllForm] = Form.useForm();
  const [editTarget, setEditTarget] = useState<Item | null>(null);
  const [saving, setSaving] = useState(false);

  const openEdit = (item: Item) => {
    setEditTarget(item);
    editAllForm.setFieldsValue({
      code: item.code,
      description: item.description,
      release_id: item.release_id ?? undefined,
      iteration_id: item.iteration_id ?? undefined,
      b_version_id: item.b_version_id ?? undefined,
    });
  };

  const saveAll = async (v: { code: string; description: string; iteration_id?: number; b_version_id?: number }) => {
    setSaving(true);
    try {
      await api.patch(`/items/${editTarget!.id}`, {
        ...v,
        release_id: editTarget!.release_id,
      });
      message.success('已保存');
      setEditTarget(null);
      load();
    } catch (e: any) {
      message.error(e.response?.data?.error ?? '保存失败');
    } finally {
      setSaving(false);
    }
  };

  // 打开评审弹窗：展示用例内容，底部内嵌通过/驳回
  const openReview = async (tc: TestCase, itemId: number) => {
    try {
      const content = (await api.get(`/test-cases/${tc.id}/content`, { responseType: 'text', transformResponse: [(d) => d] })).data;
      setReviewCase({ tc, itemId, content });
    } catch {
      message.error('用例文件已丢失（可能被移动或删除）');
    }
  };

  // 评审：先关弹窗再提交，完成后刷新子表与列表
  const review = async (tc: TestCase, action: 'approve' | 'reject') => {
    const itemId = reviewCase?.itemId;
    setReviewCase(null);
    await api.post(`/test-cases/${tc.id}/review`, { action });
    message.success(action === 'approve' ? '已通过' : '已驳回');
    if (itemId != null) {
      await loadCases(itemId);
      load();
    }
  };

  // 删除用例
  const deleteCase = async (tc: TestCase, itemId: number) => {
    await api.delete(`/test-cases/${tc.id}`);
    message.success('用例已删除');
    await loadCases(itemId);
    load();
  };

  // ---------- 执行 ----------
  // 点击「执行」：依次检查 验证数据脚本（服务+版本）、用例评审状态，通过后才打开环境弹窗
  const openExec = async (item: Item) => {
    if (item.service_id && item.release_id) {
      const { data: vs } = await api.get('/verification-scripts', {
        params: { service_id: item.service_id, release_id: item.release_id },
      });
      if (!vs) {
        message.warning('当前服务+版本尚未上传验证数据脚本（init_data.sql），请先在页面右上角上传');
        return;
      }
    }
    const rows = (await api.get(`/items/${item.id}/test-cases`)).data as TestCase[];
    const notApproved = rows.filter((tc) => tc.review_status !== 'approved');
    if (rows.length > 0 && notApproved.length > 0) {
      message.warning(`该单据存在 ${notApproved.length} 个未完成评审的用例，请先完成评审`);
      return;
    }
    execForm.setFieldsValue({ ip: undefined, username: undefined, password: undefined, ssh_port: 22 });
    setExecTarget(item);
  };

  // 提交执行：后端为该单据下所有评审通过的用例建执行任务（并发1队列，异步）
  const submitExec = async (v: { ip: string; username: string; password: string; ssh_port: number }) => {
    if (!execTarget) return;
    setExecSubmitting(true);
    try {
      const { data } = await api.post(`/items/${execTarget.id}/execute`, v);
      message.success(`已提交执行：${data.case_count} 个用例排队中`);
      setExecTarget(null);
      await loadCases(execTarget.id);
    } catch (e: any) {
      message.error(e.response?.data?.error ?? '提交执行失败');
    } finally {
      setExecSubmitting(false);
    }
  };

  // 用例子表：展开行内渲染；表头带上传按钮（可多选）
  const renderCaseTable = (item: Item) => {
    const cases = casesByItem[item.id] ?? [];
    return (
      <div className="zhuance-subtable">
        <Table
          rowKey="id" size="small" pagination={false} dataSource={cases}
          columns={[
            {
              // 用空首列承载上传按钮，与「文件名」列头对齐（与版本/服务页新建按钮同风格）
              title: (
                <Upload
                  accept=".yaml,.yml" showUploadList={false} multiple
                  beforeUpload={(file) => { uploadCase(file, item.id); return false; }}
                >
                  <Button size="small" type="primary" icon={<UploadOutlined />}>上传用例</Button>
                </Upload>
              ),
              width: 120,
            },
            { title: '文件名', dataIndex: 'filename', ellipsis: true },
            { title: '评审状态', width: 100, render: (_: unknown, tc: TestCase) => <Tag color={reviewColor[tc.review_status]}>{reviewText[tc.review_status]}</Tag> },
            {
              title: '执行状态', width: 100,
              render: (_: unknown, tc: TestCase) => <Tag color={execColor[tc.execution_status]}>{execText[tc.execution_status] ?? tc.execution_status}</Tag>,
            },
            {
              title: '执行时间', width: 150,
              render: (_: unknown, tc: TestCase) => <Typography.Text type="secondary">{tc.executed_at ?? '-'}</Typography.Text>,
            },
            {
              title: '操作', width: 190,
              render: (_: unknown, tc: TestCase) => (
                <Space size={4}>
                  <Button size="small" onClick={() => openReview(tc, item.id)}>评审</Button>
                  {tc.result_json && (
                    <Button size="small" icon={<FileTextOutlined />} onClick={() => setReportCase({ tc, itemId: item.id })}>报告</Button>
                  )}
                  <Popconfirm title="删除该用例？" onConfirm={() => deleteCase(tc, item.id)}>
                    <Button size="small" danger icon={<DeleteOutlined />} />
                  </Popconfirm>
                </Space>
              ),
            },
          ]}
          locale={{ emptyText: '暂无用例' }}
        />
      </div>
    );
  };

  return (
    <div className="zhuance-panel">
      {/* 筛选栏：内边距使其不贴卡片边界；字段居左可换行，查询/重置固定在右侧（位置与筛选条件数量无关） */}
      <Form
        form={filterForm} layout="inline"
        style={{ marginBottom: 12, padding: '12px 16px', rowGap: 12 }}
        onFinish={(v) => {
          setPage(1);
          const code = v.code?.trim() || undefined;
          setFilters({ code, description: v.description?.trim() || undefined, iteration_id: v.iteration_id, b_version_id: v.b_version_id });
          // 同步到 URL，便于刷新/回退后保留筛选状态
          setSearchParams(code ? { code } : {});
        }}
      >
        <Form.Item name="code"><Input allowClear placeholder={codeLabel} style={{ width: 180 }} /></Form.Item>
        <Form.Item name="description"><Input allowClear placeholder="标题" style={{ width: 200 }} /></Form.Item>
        <Form.Item name="iteration_id">
          <Select
            allowClear placeholder="迭代" style={{ width: 160 }}
            options={releases.flatMap((r) => r.iterations.map((it) => ({ value: it.id, label: `${it.code}（${r.name}）` })))}
            onChange={() => setPage(1)}
          />
        </Form.Item>
        <Form.Item name="b_version_id">
          <Select
            allowClear showSearch optionFilterProp="label" placeholder="B版本" style={{ width: 160 }}
            options={releases.flatMap((r) => r.iterations.flatMap((it) => it.bVersions.map((bv) => ({ value: bv.id, label: `${bv.version}（${it.code}）` }))))}
            onChange={() => setPage(1)}
          />
        </Form.Item>
        {/* 按钮区 marginLeft:auto 固定靠右，不随筛选条件数量移动 */}
        <Form.Item style={{ marginInlineEnd: 0, marginLeft: 'auto' }}>
          <Space>
            <Button type="primary" htmlType="submit" icon={<SearchOutlined />}>查询</Button>
            <Button onClick={() => { filterForm.resetFields(); setPage(1); setFilters({}); setSearchParams({}); }}>
              重置
            </Button>
          </Space>
        </Form.Item>
      </Form>
      <Table
        rowKey="id" loading={loading} dataSource={list} scroll={{ x: 900 }}
        pagination={{
          current: page, pageSize, total, showSizeChanger: true, pageSizeOptions: [5, 10, 20, 50], showTotal: (t) => `共 ${t} 条`,
          onChange: (p, ps) => { setPage(p); setPageSize(ps); },
        }}
        expandable={{
          // 新建按钮占用展开图标列的表头，保证「单号」列头与数据行同列对齐（与版本/服务页一致）
          // 数据行展开后显示用例子表；展开图标恢复行内展示
          expandedRowKeys: expandedIds,
          onExpandedRowsChange: (keys) => setExpandedIds([...keys] as number[]),
          expandedRowRender: (item: Item) => renderCaseTable(item),
          onExpand: (expanded, record) => { if (expanded) loadCases(record.id); },
          columnTitle: (
            <Button size="small" type="primary"
              onClick={() => {
                // 版本直接取顶部「当前版本」，弹窗内不再选择
                form.setFieldsValue({ release_id: currentRelease?.id, iteration_id: undefined, b_version_id: undefined });
                setCreateModal(true);
              }}>
              新建{type === 'demand' ? '需求' : '问题单'}
            </Button>
          ),
          columnWidth: 120,
        }}
        columns={[
          {
            title: codeLabel, dataIndex: 'code', width: 120,
            render: (c: string) => <Typography.Text strong>{c}</Typography.Text>,
          },
          // 标题列不设宽，吃掉剩余全部空间（其余列尽量收紧）
          { title: '标题', dataIndex: 'description', ellipsis: true },
          { title: '迭代', dataIndex: 'iteration_code', width: 100, render: (c: string) => c ?? '-' },
          { title: 'B版本', dataIndex: 'b_version', width: 110, render: (v: string) => (v ? <Tag color="blue">{v}</Tag> : <Tag>未关联</Tag>) },
          { title: '用例执行状态', width: 110, render: (_: unknown, i: Item) => `${i.approved_count}/${i.case_count} 通过` },
          {
            title: '操作', width: 200, fixed: 'right' as const,
            render: (_: unknown, i: Item) => (
              <Space size={4}>
                <Button size="small" onClick={() => openEdit(i)}>编辑</Button>
                <Button
                  size="small" type="primary" ghost icon={<PlayCircleOutlined />}
                  disabled={i.case_count === 0}
                  onClick={() => openExec(i)}
                >
                  执行
                </Button>
                <Popconfirm title="删除该单据及其下用例？" onConfirm={() => deleteItem(i)}>
                  <Button size="small" danger>删除</Button>
                </Popconfirm>
              </Space>
            ),
          },
        ]}
      />

      {/* 创建弹窗 */}
      <Modal title={`新建${type === 'demand' ? '需求' : '问题单'}（版本：${currentRelease?.name ?? '未选择'}）`} open={createModal} onCancel={() => setCreateModal(false)} onOk={() => form.submit()}>
        <Form form={form} layout="vertical" onFinish={create}>
          <Form.Item name="code" label={codeLabel} rules={[{ required: true }]}><Input /></Form.Item>
          <Form.Item name="description" label="标题" rules={[{ required: true, message: '请输入标题' }]}><Input.TextArea rows={3} /></Form.Item>
          {/* 版本由顶部「当前版本」决定，不在弹窗内选择 */}
          <Form.Item noStyle shouldUpdate>
            {({ getFieldValue }) => {
              const relId = getFieldValue('release_id');
              const its = releases.find((r) => r.id === relId)?.iterations ?? [];
              return (
                <Form.Item name="iteration_id" label="关联迭代">
                  <Select
                    allowClear placeholder={relId ? '选择迭代（可选）' : '先选版本'} disabled={!relId}
                    onChange={() => form.setFieldsValue({ b_version_id: undefined })}
                    options={its.map((it) => ({ value: it.id, label: it.code }))}
                  />
                </Form.Item>
              );
            }}
          </Form.Item>
          <Form.Item noStyle shouldUpdate>
            {({ getFieldValue }) => {
              const rel = releases.find((r) => r.id === getFieldValue('release_id'));
              const itId = getFieldValue('iteration_id');
              // 选了迭代 → 只列该迭代下的B版本；未选迭代 → 列出该版本下所有B版本（按迭代分组）
              const allBvs = (rel?.iterations ?? []).flatMap((it) => it.bVersions.map((bv) => ({ ...bv, itCode: it.code })));
              const bvs = itId
                ? allBvs.filter((bv) => bv.iteration_id === itId)
                : allBvs;
              const options: DefaultOptionType[] = itId
                ? bvs.map((bv) => ({ value: bv.id, label: bv.version }))
                : (rel?.iterations ?? [])
                    .filter((it) => it.bVersions.length > 0)
                    .map((it) => ({
                      label: `迭代 ${it.code}`,
                      options: it.bVersions.map((bv) => ({ value: bv.id, label: bv.version })),
                    }));
              return (
                <Form.Item name="b_version_id" label="关联B版本">
                  <Select
                    allowClear showSearch optionFilterProp="label"
                    placeholder={bvs.length ? '选择B版本' : '该版本下暂无B版本'}
                    disabled={!rel || !bvs.length}
                    onChange={(bvId?: number) => {
                      // 选中B版本后自动关联其所属迭代（setFieldsValue 不会触发迭代Select的onChange，无回环）
                      const bv = bvId ? allBvs.find((b) => b.id === bvId) : undefined;
                      if (bv) form.setFieldsValue({ iteration_id: bv.iteration_id });
                    }}
                    options={options}
                  />
                </Form.Item>
              );
            }}
          </Form.Item>
        </Form>
      </Modal>

      {/* 编辑弹窗：仅表单，用例管理已移到列表子表 */}
      <Modal
        title={codeLabel}
        open={!!editTarget} width={640}
        onCancel={() => setEditTarget(null)} onOk={() => editAllForm.submit()}
        okText="保存" confirmLoading={saving}
      >
        {editTarget && (
          <Form form={editAllForm} layout="vertical" onFinish={saveAll}>
            <Form.Item name="code" label={codeLabel} rules={[{ required: true, message: '不能为空' }]}>
              <Input />
            </Form.Item>
            <Form.Item name="description" label="标题" rules={[{ required: true, message: '请输入标题' }]}>
              <Input.TextArea rows={3} />
            </Form.Item>
            {/* 版本由顶部「当前版本」决定；迭代/B版本级联选择 */}
            <Form.Item noStyle shouldUpdate>
              {({ getFieldValue }) => {
                const relId = getFieldValue('release_id');
                const its = releases.find((r) => r.id === relId)?.iterations ?? [];
                return (
                  <Form.Item name="iteration_id" label="关联迭代">
                    <Select
                      allowClear placeholder={relId ? '选择迭代（可选）' : '先选版本'} disabled={!relId}
                      onChange={() => editAllForm.setFieldsValue({ b_version_id: undefined })}
                      options={its.map((it) => ({ value: it.id, label: it.code }))}
                    />
                  </Form.Item>
                );
              }}
            </Form.Item>
            <Form.Item noStyle shouldUpdate>
              {({ getFieldValue }) => {
                const rel = releases.find((r) => r.id === getFieldValue('release_id'));
                const itId = getFieldValue('iteration_id');
                // 与新建弹窗一致：选了迭代只列该迭代的B版本，未选列出版本下全部（按迭代分组）
                const allBvs = (rel?.iterations ?? []).flatMap((it) => it.bVersions.map((bv) => ({ ...bv, itCode: it.code })));
                const bvs = itId ? allBvs.filter((bv) => bv.iteration_id === itId) : allBvs;
                const options: DefaultOptionType[] = itId
                  ? bvs.map((bv) => ({ value: bv.id, label: bv.version }))
                  : (rel?.iterations ?? [])
                      .filter((it) => it.bVersions.length > 0)
                      .map((it) => ({
                        label: `迭代 ${it.code}`,
                        options: it.bVersions.map((bv) => ({ value: bv.id, label: bv.version })),
                      }));
                return (
                  <Form.Item name="b_version_id" label="关联B版本">
                    <Select
                      allowClear showSearch optionFilterProp="label"
                      placeholder={bvs.length ? '选择B版本' : '该版本下暂无B版本'}
                      disabled={!rel || !bvs.length}
                      onChange={(bvId?: number) => {
                        // 选中B版本后自动关联其所属迭代（setFieldsValue 不会触发迭代Select的onChange，无回环）
                        const bv = bvId ? allBvs.find((b) => b.id === bvId) : undefined;
                        if (bv) editAllForm.setFieldsValue({ iteration_id: bv.iteration_id });
                      }}
                      options={options}
                    />
                  </Form.Item>
                );
              }}
            </Form.Item>
          </Form>
        )}
      </Modal>

      {/* 评审弹窗：展示用例内容，底部内嵌通过/驳回 */}
      <Modal
        title={`评审用例：${reviewCase?.tc.filename ?? ''}`} open={!!reviewCase} width={640}
        onCancel={() => setReviewCase(null)}
        footer={
          reviewCase && (
            <Space>
              <Button onClick={() => setReviewCase(null)}>取消</Button>
              <Button danger disabled={reviewCase.tc.review_status === 'rejected'} onClick={() => review(reviewCase.tc, 'reject')}>驳回</Button>
              <Button type="primary" disabled={reviewCase.tc.review_status === 'approved'} onClick={() => review(reviewCase.tc, 'approve')}>通过</Button>
            </Space>
          )
        }
      >
        <Tag color={reviewColor[reviewCase?.tc.review_status ?? '']}>{reviewText[reviewCase?.tc.review_status ?? ''] ?? '未知状态'}</Tag>
        <pre style={{ background: '#f6f6f6', padding: 12, maxHeight: 480, overflow: 'auto', fontSize: 12, whiteSpace: 'pre-wrap', marginTop: 12 }}>
          {reviewCase?.content}
        </pre>
      </Modal>

      {/* 执行弹窗：填写目标环境，提交后异步执行该单据下所有评审通过的用例 */}
      <Modal
        title={`执行用例：${execTarget?.code ?? ''}`}
        open={!!execTarget}
        onCancel={() => setExecTarget(null)}
        onOk={() => execForm.submit()}
        okText="开始执行" confirmLoading={execSubmitting}
      >
        {execTarget && (
          <Form form={execForm} layout="vertical" onFinish={submitExec} requiredMark="optional">
            <Typography.Paragraph type="secondary" style={{ marginTop: 0 }}>
              将对该单据下所有评审通过的用例依次执行（异步进行，可继续其他操作，执行期间不能重复执行该单据）。
            </Typography.Paragraph>
            <Form.Item name="ip" label="目标 IP" rules={[{ required: true, message: '请输入目标 IP' }]}>
              <Input placeholder="如 192.168.1.100" />
            </Form.Item>
            <Form.Item name="username" label="用户名" rules={[{ required: true, message: '请输入用户名' }]}>
              <Input placeholder="SSH 登录用户名" autoComplete="off" />
            </Form.Item>
            <Form.Item name="password" label="密码" rules={[{ required: true, message: '请输入密码' }]}>
              <Input.Password placeholder="SSH 登录密码" autoComplete="new-password" />
            </Form.Item>
            <Form.Item name="ssh_port" label="SSH 端口" rules={[{ required: true, message: '请输入 SSH 端口' }]}>
              <InputNumber min={1} max={65535} style={{ width: 160 }} placeholder="默认 22" />
            </Form.Item>
          </Form>
        )}
      </Modal>

      {/* 报告弹窗：展示该用例最近一次执行的 JSON 报告 */}
      <Modal
        title={`执行报告：${reportCase?.tc.filename ?? ''}`} open={!!reportCase} width={640}
        onCancel={() => setReportCase(null)} footer={null}
      >
        {reportCase && (
          <>
            <Space style={{ marginBottom: 12 }}>
              <Tag color={execColor[reportCase.tc.execution_status]}>{execText[reportCase.tc.execution_status]}</Tag>
              <Typography.Text type="secondary">执行时间：{reportCase.tc.executed_at ?? '-'}</Typography.Text>
            </Space>
            <pre style={{ background: '#f6f6f6', padding: 12, maxHeight: 480, overflow: 'auto', fontSize: 12, whiteSpace: 'pre-wrap', margin: 0 }}>
              {(() => {
                try { return JSON.stringify(JSON.parse(reportCase.tc.result_json!), null, 2); }
                catch { return reportCase.tc.result_json; }
              })()}
            </pre>
          </>
        )}
      </Modal>
    </div>
  );
}
