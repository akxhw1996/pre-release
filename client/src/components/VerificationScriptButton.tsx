import { useEffect, useState } from 'react';
import { Button, Modal, Popconfirm, Space, Typography, Upload, message } from 'antd';
import { DatabaseOutlined, DeleteOutlined, UploadOutlined } from '@ant-design/icons';
import api, { VerificationScript } from '../api';

// 验证数据脚本（init_data.sql）：挂在「服务+版本」维度，执行用例时作为基础数据
// 每个服务+版本最多一个脚本；重新上传即覆盖；支持查看与删除
// 使用方：需求/问题单页顶部栏（当前服务+当前版本）与 服务 页（行内选择版本）
export default function VerificationScriptButton({
  serviceId, releaseId, size = 'middle',
}: { serviceId: number; releaseId: number; size?: 'small' | 'middle' }) {
  const [script, setScript] = useState<VerificationScript | null>(null);
  const [viewOpen, setViewOpen] = useState(false);
  const [content, setContent] = useState('');
  const [loading, setLoading] = useState(false);

  const load = async () => {
    try {
      const { data } = await api.get('/verification-scripts', { params: { service_id: serviceId, release_id: releaseId } });
      setScript(data ?? null);
    } catch { setScript(null); }
  };
  useEffect(() => { load(); }, [serviceId, releaseId]);

  const uploadSql = async (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    try {
      await api.post('/verification-scripts', fd, { params: { service_id: serviceId, release_id: releaseId } });
      message.success('验证数据脚本已上传并关联');
      load();
    } catch (e: any) {
      message.error(e.response?.data?.error ?? '上传失败');
    }
    return false; // 阻止 antd 默认上传行为
  };

  const view = async () => {
    setViewOpen(true);
    setLoading(true);
    try {
      const { data } = await api.get('/verification-scripts/content', {
        params: { service_id: serviceId, release_id: releaseId },
        responseType: 'text', transformResponse: [(d) => d],
      });
      setContent(data);
    } catch (e: any) {
      message.error(e.response?.data?.error ?? '读取脚本失败');
      setViewOpen(false);
    } finally { setLoading(false); }
  };

  const remove = async () => {
    await api.delete('/verification-scripts', { params: { service_id: serviceId, release_id: releaseId } });
    message.success('已删除关联的验证数据脚本');
    setViewOpen(false);
    load();
  };

  return (
    <>
      <Space size={4}>
        <Upload accept=".sql" showUploadList={false} beforeUpload={uploadSql}>
          <Button size={size} icon={<DatabaseOutlined />}>上传验证数据</Button>
        </Upload>
        {script && (
          <>
            <Button size={size} onClick={view}>查看</Button>
            <Popconfirm title="删除该验证数据脚本？" onConfirm={remove}>
              <Button size={size} danger icon={<DeleteOutlined />} />
            </Popconfirm>
          </>
        )}
      </Space>
      <Modal
        title={<Space><DatabaseOutlined />验证数据脚本：{script?.filename ?? 'init_data.sql'}</Space>}
        open={viewOpen} onCancel={() => setViewOpen(false)} footer={null} width={720}
      >
        <Typography.Paragraph type="secondary" style={{ marginBottom: 8 }}>
          关联：服务 #{serviceId} × 版本 #{releaseId}；执行该服务+版本下的用例时作为基础数据注入。
          {script?.uploaded_at && <>　上传时间：{script.uploaded_at}</>}
        </Typography.Paragraph>
        <pre
          className="zhuance-code-view"
          style={{
            maxHeight: 480, overflow: 'auto', background: '#f7f9fc', borderRadius: 8,
            padding: 12, fontSize: 12, margin: 0, whiteSpace: 'pre-wrap',
          }}
        >
          {loading ? '加载中…' : content}
        </pre>
      </Modal>
    </>
  );
}
