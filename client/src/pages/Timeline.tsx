import { useEffect, useState } from 'react';
import { Empty, Spin, Tag, Timeline as AntTimeline, Typography } from 'antd';
import type { TimelineItemProps } from 'antd';
import { useNavigate } from 'react-router-dom';
import api, { BVersion, Item } from '../api';
import { useService } from '../serviceContext';

// 转测信息：当前服务+版本下，B版本按转测时间升序排成纵向时间轴，并标注当前时间节点（绿点 + 「今天/当前」标签）；
// 关联需求/问题单显示单号、标题（超长截断省略号，悬浮显示完整标题）与用例通过状态
export default function Timeline() {
  const { current: currentService, currentRelease } = useService();
  const navigate = useNavigate();
  const [items, setItems] = useState<Item[]>([]);
  const [loading, setLoading] = useState(false);

  const load = async () => {
    if (!currentService || !currentRelease) { setItems([]); return; }
    setLoading(true);
    try {
      setItems((await api.get('/items', {
        params: { service_id: currentService.id, release_id: currentRelease.id },
      })).data as Item[]);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { load(); }, [currentService?.id, currentRelease?.id]);

  // 该版本下所有B版本（带所属迭代），按转测时间升序（未填转测时间的排最后，按版本号排序保证稳定）
  const release = currentRelease;
  const bvList: { bv: BVersion; iterationCode: string | null }[] = (release?.iterations ?? [])
    .flatMap((it) => (it.bVersions ?? []).map((bv) => ({ bv, iterationCode: it.code })))
    .sort((a, b) => {
      const ta = a.bv.zhuan_ce_time ?? '';
      const tb = b.bv.zhuan_ce_time ?? '';
      if (ta && tb && ta !== tb) return ta < tb ? -1 : 1;
      if (ta && !tb) return -1;
      if (!ta && tb) return 1;
      return a.bv.version < b.bv.version ? -1 : 1;
    });

  const itemsOf = (bvId: number) => items.filter((i) => i.b_version_id === bvId);

  // 当前时间节点：标注到第一个「转测时间 >= 今天」的 B 版本之前（其余情况追加到末尾）
  const today = new Date().toISOString().slice(0, 10);
  const nowNode: TimelineItemProps = {
    key: '__now__',
    color: 'green',
    dot: (
      <Tag color="green" style={{ marginInlineEnd: 0 }}>
        今天 {today}
      </Tag>
    ),
    // 行内留白，与下方 B 版本节点拉开距离
    children: <div style={{ paddingBottom: 20 }} />,
  };
  const insertAt = bvList.findIndex(({ bv }) => (bv.zhuan_ce_time ?? '') >= today);
  const timelineItems: TimelineItemProps[] =
    insertAt >= 0
      ? bvList.slice(0, insertAt).map(mkItem).concat(nowNode, bvList.slice(insertAt).map(mkItem))
      : bvList.map(mkItem).concat(nowNode);

  function mkItem({ bv, iterationCode }: { bv: BVersion; iterationCode: string | null }): TimelineItemProps {
    const related = itemsOf(bv.id);
    const label = bv.zhuan_ce_time
      ? <Typography.Text strong style={{ fontSize: 14 }}>{bv.zhuan_ce_time}</Typography.Text>
      : <Tag>未填转测时间</Tag>;
    return {
      key: bv.id,
      label,
      color: related.length ? 'blue' : 'gray',
      children: (
        <div>
          <Typography.Text strong style={{ fontSize: 14 }}>
            <Tag color="blue">{bv.version}</Tag>
          </Typography.Text>
          {iterationCode && <Typography.Text type="secondary" style={{ marginLeft: 4 }}>迭代 {iterationCode}</Typography.Text>}
          {related.length > 0 && (
            <div style={{ marginTop: 6 }}>
              {related.map((i: Item) => {
                const allApproved = i.case_count > 0 && i.approved_count === i.case_count;
                // 单号可点击：跳转到需求/问题单页并按该单号筛选
                const target = i.type === 'demand' ? '/demands' : '/bugs';
                return (
                  <div key={i.id} style={{ borderBottom: '1px solid #f0f2f7' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 4px' }}>
                      <Typography.Link
                        strong
                        onClick={() => navigate(`${target}?code=${encodeURIComponent(i.code)}`)}
                      >
                        {i.code}
                      </Typography.Link>
                      {/* 标题过长截断省略号，悬浮显示完整内容 */}
                      <Typography.Text
                        type="secondary"
                        style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                        title={i.description}
                      >
                        {i.description || '（无标题）'}
                      </Typography.Text>
                      <Tag color={allApproved ? 'success' : 'warning'}>{i.approved_count}/{i.case_count} 通过</Tag>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ),
    };
  }

  return (
    <div className="zhuance-panel" style={{ padding: '16px 20px' }}>
      {!currentService || !currentRelease ? (
        <Empty description="请先在顶部选择服务和版本" />
      ) : loading ? (
        <div style={{ textAlign: 'center', padding: 40 }}><Spin /></div>
      ) : bvList.length === 0 ? (
        <Empty description="当前版本下暂无B版本，请先到「版本管理」页创建" />
      ) : (
        <AntTimeline
          className="zhuance-timeline"
          mode="left"
          items={timelineItems}
        />
      )}
    </div>
  );
}
