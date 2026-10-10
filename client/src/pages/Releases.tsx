import { useEffect, useState } from 'react';
import { Button, DatePicker, Form, Input, Modal, Popconfirm, Space, Table, Tag, Typography, message } from 'antd';
import dayjs from 'dayjs';
import api, { BVersion, Iteration, Release } from '../api';
import { useService } from '../serviceContext';

const dateFormat = 'YYYY-MM-DD';

// 版本管理：版本 → 迭代 → B版本 三层树形结构
// 每层的新增入口只放在本层表格底部；上层操作列不放重复按钮
export default function Releases() {
  const { reload: reloadServiceCtx } = useService();
  const [list, setList] = useState<Release[]>([]);
  const [loading, setLoading] = useState(false);

  const [itModalFor, setItModalFor] = useState<Release | null>(null);
  const [bvModalFor, setBvModalFor] = useState<Iteration | null>(null);
  // 编辑弹窗：editTarget.kind 决定编辑对象，id 为 -1 表示新建
  const [editTarget, setEditTarget] = useState<{ kind: 'release' | 'iteration' | 'bversion'; id: number; parentName: string } | null>(null);
  const [relForm] = Form.useForm();
  const [itForm] = Form.useForm();
  const [bvForm] = Form.useForm();

  const load = async () => {
    setLoading(true);
    try {
      setList((await api.get('/releases')).data);
      // 版本树变化后刷新全局「当前版本」候选（需求/问题单页顶部选择器）
      await reloadServiceCtx();
    } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, []);

  const addRelease = async (v: { name: string }) => {
    await api.post('/releases', v);
    message.success('版本已创建');
    setEditTarget(null); relForm.resetFields(); load();
  };

  const editRelease = async (v: { name: string }) => {
    await api.patch(`/releases/${editTarget!.id}`, v);
    message.success('已保存');
    setEditTarget(null); load();
  };

  const deleteRelease = async (rel: Release) => {
    await api.delete(`/releases/${rel.id}`);
    message.success('版本已删除（其下迭代、B版本及相关需求/问题单一并删除）');
    load();
  };

  const addIteration = async (v: { code: string; range: [dayjs.Dayjs, dayjs.Dayjs] }) => {
    await api.post(`/releases/${itModalFor!.id}/iterations`, {
      code: v.code,
      start_date: v.range[0].format(dateFormat),
      end_date: v.range[1].format(dateFormat),
    });
    message.success('迭代已创建');
    setItModalFor(null); setEditTarget(null); itForm.resetFields(); load();
  };

  const editIteration = async (v: { code: string; range: [dayjs.Dayjs, dayjs.Dayjs] }) => {
    await api.patch(`/iterations/${editTarget!.id}`, {
      code: v.code,
      start_date: v.range[0].format(dateFormat),
      end_date: v.range[1].format(dateFormat),
    });
    message.success('已保存');
    setEditTarget(null); load();
  };

  const deleteIteration = async (it: Iteration) => {
    await api.delete(`/iterations/${it.id}`);
    message.success('迭代已删除（其下B版本及相关需求/问题单一并删除）');
    load();
  };

  const addBVersion = async (v: { version: string; zhuan_ce_time?: dayjs.Dayjs | null }) => {
    await api.post(`/iterations/${bvModalFor!.id}/b-versions`, {
      version: v.version,
      zhuan_ce_time: v.zhuan_ce_time ? v.zhuan_ce_time.format(dateFormat) : null,
    });
    message.success('B版本已创建');
    setBvModalFor(null); setEditTarget(null); bvForm.resetFields(); load();
  };

  const editBVersion = async (v: { version: string; zhuan_ce_time?: dayjs.Dayjs | null }) => {
    await api.patch(`/b-versions/${editTarget!.id}`, {
      version: v.version,
      zhuan_ce_time: v.zhuan_ce_time ? v.zhuan_ce_time.format(dateFormat) : null,
    });
    message.success('已保存');
    setEditTarget(null); load();
  };

  const deleteBVersion = async (bv: BVersion) => {
    await api.delete(`/b-versions/${bv.id}`);
    message.success('B版本已删除（相关需求/问题单一并删除）');
    load();
  };

  // 展开状态完全由用户手动控制，不自动展开
  const [expandedKeys, setExpandedKeys] = useState<React.Key[]>([]);

  return (
    <div className="zhuance-panel">
      <Table
        rowKey="id" loading={loading} dataSource={list}
        pagination={false}
        expandable={{
          expandedRowKeys: expandedKeys,
          onExpandedRowsChange: (keys) => setExpandedKeys([...keys]),
          // 新建按钮占用展开图标列的表头，保证「版本名称」列头与数据行名称同列对齐
          columnTitle: (
            <Button size="small" type="primary"
              onClick={() => { setEditTarget({ kind: 'release', id: -1, parentName: '' }); relForm.resetFields(); }}>
              新建版本
            </Button>
          ),
          columnWidth: 160,
          // ===== 第二层：迭代 =====
          expandedRowRender: (rel) => (
            <div className="zhuance-subtable">
              <Table
                rowKey="id" size="small" pagination={false}
                dataSource={rel.iterations}
                expandable={{
                  // 新建迭代占用子表展开图标列的表头，保证「迭代编号」列头与数据行对齐
                  columnTitle: (
                    <Button size="small" type="primary"
                      onClick={() => { setItModalFor(rel); itForm.resetFields(); setEditTarget({ kind: 'iteration', id: -1, parentName: '' }); }}>
                      新建迭代
                    </Button>
                  ),
                  columnWidth: 160,
                  // ===== 第三层：B版本 =====
                  expandedRowRender: (it: Iteration) => (
                    <div className="zhuance-subtable">
                      <Table
                        rowKey="id" size="small" pagination={false}
                        dataSource={it.bVersions ?? []}
                        columns={[
                          {
                            // 最内层没有展开列，用空首列承载新建按钮，保证「版本号」列头与数据行对齐
                            title: (
                              <Button size="small" type="primary"
                                onClick={() => { setBvModalFor(it); bvForm.resetFields(); setEditTarget({ kind: 'bversion', id: -1, parentName: '' }); }}>
                                新建B版本
                              </Button>
                            ),
                            width: 160,
                          },
                          {
                            title: '版本号', dataIndex: 'version',
                            render: (v: string) => <Tag color="blue">{v}</Tag>,
                          },
                          { title: '转测时间', dataIndex: 'zhuan_ce_time', width: 130, render: (v: string) => v || '-' },
                          {
                            title: '操作', width: 140,
                            render: (_: unknown, bv: BVersion) => (
                              <Space size={4}>
                                <Button size="small"
                                  onClick={() => { setEditTarget({ kind: 'bversion', id: bv.id, parentName: bv.version }); bvForm.setFieldsValue({ version: bv.version, zhuan_ce_time: bv.zhuan_ce_time ? dayjs(bv.zhuan_ce_time, dateFormat) : undefined }); }}>
                                  编辑
                                </Button>
                                <Popconfirm title="删除该B版本及其相关需求/问题单？" onConfirm={() => deleteBVersion(bv)}>
                                  <Button size="small" danger>删除</Button>
                                </Popconfirm>
                              </Space>
                            ),
                          },
                        ]}
                        locale={{ emptyText: '该迭代下暂无B版本' }}
                      />
                    </div>
                  ),
                }}
                columns={[
                  {
                    title: '迭代编号', dataIndex: 'code',
                    render: (c: string) => <Typography.Text strong>{c}</Typography.Text>,
                  },
                  { title: '开始日期', dataIndex: 'start_date', width: 130 },
                  { title: '结束日期', dataIndex: 'end_date', width: 130 },
                  { title: 'B版本数', width: 100, render: (_: unknown, it: Iteration) => (it.bVersions ?? []).length },
                {
                  title: '操作', width: 140,
                  render: (_: unknown, it: Iteration) => (
                    <Space size={4}>
                      <Button size="small"
                        onClick={() => {
                          setEditTarget({ kind: 'iteration', id: it.id, parentName: it.code });
                          itForm.setFieldsValue({
                            code: it.code,
                            range: [dayjs(it.start_date, dateFormat), dayjs(it.end_date, dateFormat)],
                          });
                        }}>
                        编辑
                      </Button>
                      <Popconfirm title="删除该迭代及其B版本和相关需求/问题单？" onConfirm={() => deleteIteration(it)}>
                        <Button size="small" danger>删除</Button>
                      </Popconfirm>
                    </Space>
                  ),
                },
                ]}
                locale={{ emptyText: '该版本下暂无迭代' }}
              />
            </div>
          ),
        }}
        columns={[
          {
            title: '版本名称', dataIndex: 'name',
            render: (n: string) => <Typography.Text strong style={{ fontSize: 14 }}>{n}</Typography.Text>,
          },
          { title: '迭代数', width: 100, render: (_: unknown, rel: Release) => rel.iterations.length },
          {
            title: '操作', width: 160,
            render: (_: unknown, rel: Release) => (
              <Space size={4}>
                <Button size="small"
                  onClick={() => { setEditTarget({ kind: 'release', id: rel.id, parentName: rel.name }); relForm.setFieldsValue({ name: rel.name }); }}>
                  编辑
                </Button>
                <Popconfirm title="删除该版本及其下所有迭代、B版本和相关需求/问题单？" onConfirm={() => deleteRelease(rel)}>
                  <Button size="small" danger>删除</Button>
                </Popconfirm>
              </Space>
            ),
          },
        ]}
      />

      {/* 编辑版本 */}
      <Modal
        title={editTarget?.id === -1 ? '新建版本' : `编辑版本 → ${editTarget?.parentName ?? ''}`}
        open={editTarget?.kind === 'release'} onCancel={() => setEditTarget(null)} onOk={() => relForm.submit()}
      >
        <Form form={relForm} layout="vertical" onFinish={editTarget?.id === -1 ? addRelease : editRelease}>
          <Form.Item name="name" label="版本名称" rules={[{ required: true }]}>
            <Input placeholder="如 R2.2026Q4" />
          </Form.Item>
        </Form>
      </Modal>

      {/* 编辑迭代 */}
      <Modal
        title={editTarget?.id === -1 ? `新建迭代 → 版本 ${itModalFor?.name ?? ''}` : `编辑迭代 → ${editTarget?.parentName ?? ''}`}
        open={editTarget?.kind === 'iteration'} onCancel={() => setEditTarget(null)} onOk={() => itForm.submit()}
      >
        <Form form={itForm} layout="vertical" onFinish={editTarget?.id === -1 ? addIteration : editIteration}>
          <Form.Item name="code" label="迭代编号" rules={[{ required: true }]}><Input placeholder="如 ITER-2026-42" /></Form.Item>
          <Form.Item name="range" label="起止时间" rules={[{ required: true }]}>
            <DatePicker.RangePicker style={{ width: '100%' }} />
          </Form.Item>
        </Form>
      </Modal>

      {/* 编辑B版本 */}
      <Modal
        title={editTarget?.id === -1 ? `新建B版本 → 迭代 ${bvModalFor?.code ?? ''}` : `编辑B版本 → ${editTarget?.parentName ?? ''}`}
        open={editTarget?.kind === 'bversion'} onCancel={() => setEditTarget(null)} onOk={() => bvForm.submit()}
      >
        <Form form={bvForm} layout="vertical" onFinish={editTarget?.id === -1 ? addBVersion : editBVersion}>
          <Form.Item name="version" label="版本号" rules={[{ required: true }]}>
            <Input placeholder="如 B1.2.0-20261009" />
          </Form.Item>
          <Form.Item name="zhuan_ce_time" label="转测时间" rules={[{ required: true, message: '请选择转测时间' }]}>
            <DatePicker style={{ width: '100%' }} />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
