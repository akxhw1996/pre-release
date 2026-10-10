import { useEffect } from 'react';
import { Layout, Menu, Select, Empty } from 'antd';
import { Link, Route, BrowserRouter as Router, Routes, useLocation } from 'react-router-dom';
import { ClusterOutlined, FileTextOutlined, BugOutlined, ClockCircleOutlined, TagsOutlined } from '@ant-design/icons';
import { ServiceProvider, useService } from './serviceContext';
import Services from './pages/Services';
import Releases from './pages/Releases';
import Items from './pages/Items';
import Timeline from './pages/Timeline';
import VerificationScriptButton from './components/VerificationScriptButton';

const { Sider, Content } = Layout;

const menuItems = [
  { key: '/executions', icon: <ClockCircleOutlined />, label: <Link to="/executions">转测信息</Link> },
  { key: '/releases', icon: <TagsOutlined />, label: <Link to="/releases">版本管理</Link> },
  { key: '/services', icon: <ClusterOutlined />, label: <Link to="/services">服务</Link> },
  { key: '/demands', icon: <FileTextOutlined />, label: <Link to="/demands">需求</Link> },
  { key: '/bugs', icon: <BugOutlined />, label: <Link to="/bugs">问题单</Link> },
];

function Shell() {
  const { pathname } = useLocation();
  const { services, current, setCurrent, releases, currentRelease, setCurrentRelease, notifyRouteChange } = useService();

  const itemScoped = ['/demands', '/bugs', '/executions'].includes(pathname);
  // 默认路由 / 等同于转测信息页，菜单高亮保持一致
  const selectedKey = pathname === '/' ? '/executions' : pathname;

  // 切换页签（路由变化）时重新拉取全局服务/版本数据，避免其他页面的删除操作造成本页数据过期
  useEffect(() => { notifyRouteChange(); }, [pathname]);

  return (
    <Layout className="zhuance-layout">
      <Sider width={180} className="zhuance-sider">
        <div className="zhuance-logo">
          <span className="zhuance-title">转测管理</span>
        </div>
        <Menu
          theme="dark"
          mode="inline"
          selectedKeys={[selectedKey]}
          items={menuItems}
          style={{ borderInlineEnd: 'none' }}
        />
      </Sider>
      <Content className="zhuance-content">
        {/* 服务/版本切换条：需求/问题单/转测信息页面顶部显示；验证数据脚本按钮仅需求/问题单页显示 */}
        {itemScoped && (
          <div className="zhuance-service-bar">
            <span className="zhuance-service-label"><ClusterOutlined /> 当前服务</span>
            <Select
              value={current?.id} style={{ minWidth: 220 }}
              placeholder="选择服务"
              onChange={(id) => setCurrent(services.find((s) => s.id === id) ?? null)}
              options={services.map((s) => ({ value: s.id, label: s.name }))}
              notFoundContent="暂无服务，请先到「服务」页创建"
            />
            <span className="zhuance-service-label"><TagsOutlined /> 当前版本</span>
            <Select
              value={currentRelease?.id} style={{ minWidth: 200 }}
              placeholder="选择版本"
              onChange={(id) => setCurrentRelease(releases.find((r) => r.id === id) ?? null)}
              options={releases.map((r) => ({ value: r.id, label: r.name }))}
              notFoundContent="暂无版本，请先到「版本管理」页创建"
            />
            {/* 验证数据脚本按钮：仅需求/问题单页右上角显示（转测信息页不需要） */}
        {['/demands', '/bugs'].includes(pathname) && current && currentRelease && (
              <div style={{ marginLeft: 'auto' }}>
                <VerificationScriptButton serviceId={current.id} releaseId={currentRelease.id} />
              </div>
            )}
          </div>
        )}
        {itemScoped && !current ? (
          <div className="ant-card" style={{ padding: 40 }}>
            <Empty description="请先创建并选择一个服务" />
          </div>
        ) : (
          <Routes>
            <Route path="/" element={<Timeline />} />
            <Route path="/executions" element={<Timeline />} />
            <Route path="/releases" element={<Releases />} />
            <Route path="/iterations" element={<Releases />} />
            <Route path="/services" element={<Services />} />
            <Route path="/demands" element={<Items key={`demand-${current?.id}`} type="demand" title="需求" />} />
            <Route path="/bugs" element={<Items key={`bug-${current?.id}`} type="bug" title="问题单" />} />
          </Routes>
        )}
      </Content>
    </Layout>
  );
}

export default function App() {
  return (
    <Router>
      <ServiceProvider>
        <Shell />
      </ServiceProvider>
    </Router>
  );
}
