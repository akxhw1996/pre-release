import { useEffect, useState } from 'react';
import { Button, Form, Input, Modal, Popconfirm, Space, Table, Typography, message } from 'antd';
import api, { Service } from '../api';

// 服务管理：服务 → 微服务 两层树形结构，样式与版本管理页保持一致
// 编辑弹窗：editTarget.kind 决定编辑对象，id 为 -1 表示新建
export default function Services() {
  const [list, setList] = useState<Service[]>([]);
  const [loading, setLoading] = useState(false);
  const [msModalFor, setMsModalFor] = useState<Service | null>(null);
  const [editTarget, setEditTarget] = useState<{ kind: 'service' | 'micro'; id: number; parentName: string } | null>(null);
  const [svcForm] = Form.useForm();
  const [msForm] = Form.useForm();

  const load = async () => {
    setLoading(true);
    try { setList((await api.get('/services')).data); } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, []);

  const addService = async (v: { name: string }) => {
    await api.post('/services', v);
    message.success('服务已创建');
    setEditTarget(null); svcForm.resetFields(); load();
  };

  const editService = async (v: { name: string }) => {
    await api.patch(`/services/${editTarget!.id}`, v);
    message.success('已保存');
    setEditTarget(null); load();
  };

  const addMicro = async (v: { name: string; repo_url: string }) => {
    await api.post(`/services/${msModalFor!.id}/micro-services`, v);
    message.success('微服务已创建');
    setMsModalFor(null); setEditTarget(null); msForm.resetFields(); load();
  };

  const editMicro = async (v: { name: string; repo_url: string }) => {
    await api.patch(`/micro-services/${editTarget!.id}`, v);
    message.success('已保存');
    setEditTarget(null); load();
  };

  const deleteService = async (s: Service) => {
    await api.delete(`/services/${s.id}`);
    message.success('服务已删除（其下微服务一并删除）');
    load();
  };

  const deleteMicro = async (m: { id: number }) => {
    await api.delete(`/micro-services/${m.id}`);
    message.success('微服务已删除');
    load();
  };

  return (
    <div className="zhuance-panel">
      <Table
        rowKey="id" loading={loading} dataSource={list}
        pagination={false}
        expandable={{
          // 新建服务占用展开图标列的表头，保证「服务名称」列头与数据行名称同列对齐
          columnTitle: (
            <Button size="small" type="primary"
              onClick={() => { setEditTarget({ kind: 'service', id: -1, parentName: '' }); svcForm.resetFields(); }}>
              新建服务
            </Button>
          ),
          columnWidth: 160,
          // ===== 第二层：微服务 =====
          expandedRowRender: (s) => (
            <div className="zhuance-subtable">
              <Table
                rowKey="id" size="small" pagination={false}
                dataSource={s.microServices}
                columns={[
                  {
                    // 最内层没有展开列，用空首列承载新建按钮，保证「微服务名称」列头与数据行对齐
                    title: (
                      <Button size="small" type="primary"
                        onClick={() => { setMsModalFor(s); msForm.resetFields(); setEditTarget({ kind: 'micro', id: -1, parentName: '' }); }}>
                        新建微服务
                      </Button>
                    ),
                    width: 160,
                  },
                  {
                    title: '微服务名称', dataIndex: 'name',
                    render: (n: string) => <Typography.Text strong>{n}</Typography.Text>,
                  },
                  {
                    title: '代码仓链接', dataIndex: 'repo_url',
                    render: (u: string) => <Typography.Link href={u} target="_blank">{u}</Typography.Link>,
                  },
                  {
                    title: '操作', width: 140,
                    render: (_: unknown, m: { id: number; name: string; repo_url: string }) => (
                      <Space size={4}>
                        <Button size="small"
                          onClick={() => {
                            setEditTarget({ kind: 'micro', id: m.id, parentName: m.name });
                            msForm.setFieldsValue({ name: m.name, repo_url: m.repo_url });
                          }}>
                          编辑
                        </Button>
                        <Popconfirm title="删除该微服务？" onConfirm={() => deleteMicro(m)}>
                          <Button size="small" danger>删除</Button>
                        </Popconfirm>
                      </Space>
                    ),
                  },
                ]}
                locale={{ emptyText: '该服务下暂无微服务' }}
              />
            </div>
          ),
        }}
        columns={[
          {
            title: '服务名称', dataIndex: 'name',
            render: (n: string) => <Typography.Text strong style={{ fontSize: 14 }}>{n}</Typography.Text>,
          },
          { title: '微服务数', width: 120, render: (_: unknown, s: Service) => s.microServices.length },
          { title: '创建时间', dataIndex: 'created_at', width: 200 },
          {
            title: '操作', width: 140,
            render: (_: unknown, s: Service) => (
              <Space size={4}>
                <Button size="small"
                  onClick={() => {
                    setEditTarget({ kind: 'service', id: s.id, parentName: s.name });
                    svcForm.setFieldsValue({ name: s.name });
                  }}>
                  编辑
                </Button>
                <Popconfirm title="删除该服务及其微服务？" onConfirm={() => deleteService(s)}>
                  <Button size="small" danger>删除</Button>
                </Popconfirm>
              </Space>
            ),
          },
        ]}
      />

      {/* 编辑服务 */}
      <Modal
        title={editTarget?.id === -1 ? '新建服务' : `编辑服务 → ${editTarget?.parentName ?? ''}`}
        open={editTarget?.kind === 'service'} onCancel={() => setEditTarget(null)} onOk={() => svcForm.submit()}
      >
        <Form form={svcForm} layout="vertical" onFinish={editTarget?.id === -1 ? addService : editService}>
          <Form.Item name="name" label="服务名称" rules={[{ required: true }]}>
            <Input placeholder="如 转测平台后端" />
          </Form.Item>
        </Form>
      </Modal>

      {/* 编辑微服务 */}
      <Modal
        title={editTarget?.id === -1 ? `新建微服务 → 服务 ${msModalFor?.name ?? ''}` : `编辑微服务 → ${editTarget?.parentName ?? ''}`}
        open={editTarget?.kind === 'micro'} onCancel={() => setEditTarget(null)} onOk={() => msForm.submit()}
      >
        <Form form={msForm} layout="vertical" onFinish={editTarget?.id === -1 ? addMicro : editMicro}>
          <Form.Item name="name" label="微服务名称" rules={[{ required: true }]}>
            <Input placeholder="如 user-center" />
          </Form.Item>
          <Form.Item name="repo_url" label="代码仓链接" rules={[{ required: true }, { type: 'url', message: '请输入合法 URL' }]}>
            <Input placeholder="https://git.example.com/group/repo" />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
