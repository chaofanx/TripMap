'use client';

import { Button, Checkbox, Chip, Disclosure, Input, SearchField, Spinner, ToggleButton, toast } from '@heroui/react';
import { ChoiceGroup } from '@/components/ui/ChoiceGroup';
import { Modal } from '@/components/ui/Modal';
import { useState } from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  ExternalLink,
  Image as ImageIcon,
  Map as MapIcon,
  Plane,
  ShieldCheck,
} from 'lucide-react';
import type { AmapConfig, PlanPrefs } from '../types/trip';
import { DEFAULT_PLAN_PREFS } from '../types/trip';
import { testAmapWebServiceKey } from '../services/mapService';
import { testFlightApiKey } from '../services/flightService';
import { testUnsplashAccessKey } from '../services/cityCoverService';
import { fetchLlmModels, testLlmConnection } from '../services/llmService';
import { PlanPrefsForm } from './PlanPrefsForm';

const serviceTabs = [
  { id: 'amap', label: '高德地图', icon: MapIcon },
  { id: 'flight', label: '航班时刻', icon: Plane },
  { id: 'llm', label: 'LLM 模型', icon: Bot },
  { id: 'cover', label: '封面图', icon: ImageIcon },
] as const;

export type ServiceTab = (typeof serviceTabs)[number]['id'];

interface ServiceConfigPanelProps {
  initialTab?: ServiceTab;
  config: AmapConfig;
  onClose: () => void;
  onSave: (cfg: AmapConfig) => Promise<void>;
}

export default function ServiceConfigPanel({
  initialTab = 'amap',
  config,
  onClose,
  onSave,
}: ServiceConfigPanelProps) {
  const [tab, setTab] = useState<ServiceTab>(initialTab);
  const [saving, setSaving] = useState(false);
  const [wsKey, setWsKey] = useState(config.amapWebServiceKey || '');
  const [jsKey, setJsKey] = useState(config.amapJsKey || '');
  const [secCode, setSecCode] = useState(config.amapSecurityCode || '');
  const [airlabsKey, setAirlabsKey] = useState(config.airlabsApiKey || '');
  const [avStackKey, setAvStackKey] = useState(config.aviationstackKey || '');
  const [unsplashKey, setUnsplashKey] = useState(config.unsplashAccessKey || '');
  const [testingUnsplash, setTestingUnsplash] = useState(false);
  const [unsplashTestResult, setUnsplashTestResult] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  // LLM (OpenAI Responses compatible)
  const [llmBaseUrl, setLlmBaseUrl] = useState(config.llmBaseUrl || '');
  const [llmKeyInput, setLlmKeyInput] = useState('');
  const [qianfanKey, setQianfanKey] = useState('');
  const [jevBaseUrl, setJevBaseUrl] = useState(config.jevBaseUrl ?? '');
  const [jevModel, setJevModel] = useState(config.jevModel ?? '');
  const [jevKey, setJevKey] = useState('');
  const [jevEnableImages, setJevEnableImages] = useState(Boolean(config.jevEnableImages));
  const [clearQianfan, setClearQianfan] = useState(false);
  const [clearJev, setClearJev] = useState(false);
  const [clearLlmKey, setClearLlmKey] = useState(false);
  const [llmModel, setLlmModel] = useState(config.llmModel || '');
  const [models, setModels] = useState<string[]>([]);
  const [modelFilter, setModelFilter] = useState('');
  const [loadingModels, setLoadingModels] = useState(false);
  const [testingLlm, setTestingLlm] = useState(false);
  const [llmResult, setLlmResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [planPrefs, setPlanPrefs] = useState<PlanPrefs>(
    config.planPrefs || DEFAULT_PLAN_PREFS
  );

  const [showAdvancedJs, setShowAdvancedJs] = useState(Boolean(config.amapJsKey));
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);
  const [testingFlight, setTestingFlight] = useState(false);
  const [flightTestResult, setFlightTestResult] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  const handleTestAmap = async () => {
    if (!wsKey.trim()) {
      setTestResult({ ok: false, text: '请先粘贴高德「Web服务」Key 再点击测试' });
      return;
    }
    setTesting(true);
    setTestResult(null);
    try {
      const res = await testAmapWebServiceKey(wsKey.trim());
      if (res.ok) {
        setTestResult({
          ok: true,
          text: res.message || '连接成功！高德精准搜索与路线规划已就绪',
        });
      } else {
        setTestResult({
          ok: false,
          text: res.hint || '验证未通过，请检查 Key 类型',
        });
        if (res.hint?.includes('Web端')) {
          setShowAdvancedJs(true);
        }
      }
    } catch {
      setTestResult({ ok: false, text: '网络请求异常，请检查网络连接' });
    } finally {
      setTesting(false);
    }
  };

  const handleTestFlight = async (provider: 'airlabs' | 'aviationstack') => {
    const keyVal = provider === 'airlabs' ? airlabsKey.trim() : avStackKey.trim();
    if (!keyVal) {
      setFlightTestResult({ ok: false, text: '请先填入对应平台的免费 API Key' });
      return;
    }
    setTestingFlight(true);
    setFlightTestResult(null);
    try {
      const res = await testFlightApiKey(provider, keyVal);
      setFlightTestResult({ ok: res.ok, text: res.message });
    } catch {
      setFlightTestResult({ ok: false, text: '测试请求失败，请检查网络环境' });
    } finally {
      setTestingFlight(false);
    }
  };

  const handleLoadModels = async () => {
    if (!llmBaseUrl.trim()) {
      setLlmResult({ ok: false, text: '请先填写 base_url' });
      return;
    }
    if (!llmKeyInput.trim() && !(config.llmApiKeyConfigured && !clearLlmKey)) {
      setLlmResult({ ok: false, text: '请先填写 api_key' });
      return;
    }
    setLoadingModels(true);
    setLlmResult(null);
    const res = await fetchLlmModels(llmBaseUrl.trim(), llmKeyInput.trim());
    setLoadingModels(false);
    if (res.ok && res.models) {
      setModels(res.models);
      setLlmResult({
        ok: true,
        text: `识别到 ${res.models.length} 个模型，点击下方列表选择一个`,
      });
      if (!llmModel && res.models.length > 0) setModelFilter('');
    } else {
      setModels([]);
      setLlmResult({ ok: false, text: res.message || '获取模型列表失败' });
    }
  };

  const handleTestLlm = async () => {
    if (!llmModel.trim()) {
      setLlmResult({ ok: false, text: '请先选择或填写模型名' });
      return;
    }
    setTestingLlm(true);
    setLlmResult(null);
    const res = await testLlmConnection(
      llmBaseUrl.trim(),
      llmKeyInput.trim(),
      llmModel.trim()
    );
    setTestingLlm(false);
    setLlmResult({ ok: res.ok, text: res.message });
  };

  const handleTestUnsplash = async () => {
    if (!unsplashKey.trim() && !config.unsplashConfigured) {
      setUnsplashTestResult({ ok: false, text: '请先粘贴 Unsplash Access Key 再点击测试' });
      return;
    }
    setTestingUnsplash(true);
    setUnsplashTestResult(null);
    try {
      const res = await testUnsplashAccessKey(unsplashKey.trim());
      setUnsplashTestResult({ ok: res.ok, text: res.message });
    } catch {
      setUnsplashTestResult({ ok: false, text: '测试请求失败，请检查网络环境' });
    } finally {
      setTestingUnsplash(false);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSave({
        amapWebServiceKey: wsKey.trim(),
        amapJsKey: jsKey.trim(),
        amapSecurityCode: secCode.trim(),
        airlabsApiKey: airlabsKey.trim(),
        aviationstackKey: avStackKey.trim(),
        unsplashAccessKey: unsplashKey.trim(),
        llmBaseUrl: llmBaseUrl.trim(),
        llmModel: llmModel.trim(),
        // Only sent when the user typed a new key; the server keeps the old one otherwise
        ...(llmKeyInput.trim() ? { llmApiKey: llmKeyInput.trim() } : {}),
        ...(clearLlmKey && !llmKeyInput.trim() ? { clearLlmApiKey: true } : {}),
        ...(qianfanKey.trim() ? { qianfanApiKey: qianfanKey.trim() } : {}),
        jevBaseUrl: jevBaseUrl.trim(),
        jevModel: jevModel.trim(),
        jevEnableImages,
        ...(jevKey.trim() ? { jevApiKey: jevKey.trim() } : {}),
        ...(clearQianfan ? { clearQianfanApiKey: true } : {}),
        ...(clearJev ? { clearJevApiKey: true } : {}),
        planPrefs,
      });
      onClose();
    } catch (err) {
      setSaving(false);
      toast.danger(err instanceof Error ? err.message : '保存配置到数据库失败');
    }
  };

  return (
    <>
        <div className="shrink-0 px-4 sm:px-6 border-b border-separator">
          <ChoiceGroup label="服务配置" value={tab} onChange={setTab} className="grid w-full grid-cols-4 gap-1">
            {serviceTabs.map(({ id, label, icon: Icon }) => (
              <ToggleButton
                key={id}
                id={id}
                variant="ghost"
                className="w-full min-w-0 h-10 gap-1.5 px-1 rounded-none border-b-2 border-transparent text-xs text-muted hover:text-foreground data-[selected=true]:bg-transparent data-[selected=true]:text-accent data-[selected=true]:border-accent"
              >
                <Icon className="size-3.5 max-sm:hidden" /> {label}
              </ToggleButton>
            ))}
          </ChoiceGroup>
        </div>

        <div key={tab} className="p-4 sm:p-6 space-y-5 flex-1 min-h-0 overflow-y-auto overscroll-contain">
          {tab === 'amap' ? (
            <>
              <div className="bg-surface-secondary rounded-xl p-4 text-sm text-foreground space-y-2">
                <div className="font-semibold flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-amber-600 shrink-0" />
                  高德地图免费个人 Key（每天 5000 次调用）
                </div>
                <div className="bg-surface rounded-lg p-3 text-xs space-y-1.5 text-ink-secondary">
                  <div>
                    1. 打开{' '}
                    <a
                      href="https://console.amap.com/dev/key/app"
                      target="_blank"
                      rel="noreferrer"
                      className="text-accent font-medium underline inline-flex items-center gap-0.5"
                    >
                      高德开放平台控制台 <ExternalLink className="w-3 h-3" />
                    </a>{' '}
                    → 创建新应用 → 添加 Key
                  </div>
                  <div>
                    2. 服务平台选择{' '}
                    <Chip size="sm" className="h-auto leading-normal px-1.5 py-0.5 rounded bg-warning-soft text-warning-soft-foreground font-semibold">Web服务</Chip>
                    （只需复制 1 个 Key）
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <label htmlFor="service-amap-web" className="block text-sm font-semibold text-foreground">
                  高德「Web服务」Key（推荐）
                </label>
                <div className="flex gap-2">
                  <Input
                    id="service-amap-web"
                    type="text"
                    value={wsKey}
                    onChange={(e) => setWsKey(e.target.value)}
                    placeholder={
                      config.amapWebServiceConfigured
                        ? `已保存 ${config.amapWebServiceKeyHint || ''}，留空则不修改`
                        : '粘贴 32 位高德 Web服务 Key'
                    }
                    className="flex-1 min-w-0 px-3.5 text-sm font-mono"
                  />
                  <Button variant="primary" size="sm"
                    type="button"
                    onPress={handleTestAmap}
                    isDisabled={testing}
                    className="px-4 py-2.5 text-sm font-medium flex items-center gap-1.5 shrink-0 min-w-0"
                  >
                    {testing ? <Spinner aria-label="加载中" className="w-4 h-4" /> : null}
                    测试连接
                  </Button>
                </div>

                {testResult && (
                  <div
                    className={`flex items-start gap-2 p-3 rounded-xl text-xs leading-relaxed border ${
                      testResult.ok
                        ? 'bg-emerald-500/8 border-transparent text-success-soft-foreground'
                        : 'bg-red-500/8 border-transparent text-red-800'
                    }`}
                  >
                    {testResult.ok ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 text-danger shrink-0 mt-0.5" />
                    )}
                    <span>{testResult.text}</span>
                  </div>
                )}
              </div>

              <Disclosure isExpanded={showAdvancedJs} onExpandedChange={setShowAdvancedJs}
                className="border-t border-[#f1f3f6] pt-3">
                <Disclosure.Trigger className="text-xs text-muted hover:text-foreground underline"
                >
                  {showAdvancedJs
                    ? '收起「Web端 (JS API)」备用配置'
                    : '如果是「Web端 (JS API)」类型的 Key？点此填入'}
                </Disclosure.Trigger>

                <Disclosure.Content>
                  <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3 bg-surface-secondary p-3.5 rounded-xl border border-hairline">
                    <div>
                      <label htmlFor="service-amap-js" className="block text-xs font-medium text-ink-secondary mb-1">
                        Web端 (JS API) Key
                      </label>
                      <Input
                        id="service-amap-js"
                        type="text"
                        value={jsKey}
                        onChange={(e) => setJsKey(e.target.value)}
                        placeholder="选填：JS API Key"
                        className="w-full px-3 text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label htmlFor="service-amap-security" className="block text-xs font-medium text-ink-secondary mb-1">
                        对应安全密钥 (jscode)
                      </label>
                      <Input
                        id="service-amap-security"
                        type="text"
                        value={secCode}
                        onChange={(e) => setSecCode(e.target.value)}
                        placeholder="选填：32 位安全密钥"
                        className="w-full px-3 text-xs font-mono"
                      />
                    </div>
                  </div>
                </Disclosure.Content>
              </Disclosure>
            </>
          ) : tab === 'flight' ? (
            <>
              <div className="bg-surface-secondary rounded-xl p-4 text-xs text-ink-secondary space-y-2 leading-relaxed">
                <div className="font-semibold text-sm text-foreground flex items-center gap-1.5">
                  <Plane className="w-4 h-4 text-sky-600" />
                  仅凭航班号（如 MU5655）自动识别精准起降时间
                </div>
                <p>
                  国内航班时刻属于商业航空数据，填入以下任意一个<strong>免费开发者 API Key</strong>（无需绑卡，每月 1000 次免费额度）即可实现输入航班号直出起降时间与航站楼：
                </p>
                <div className="bg-surface rounded-lg p-3 space-y-1">
                  <div>
                    1. 打开{' '}
                    <a
                      href="https://airlabs.co/"
                      target="_blank"
                      rel="noreferrer"
                      className="text-accent font-semibold underline inline-flex items-center gap-0.5"
                    >
                      AirLabs 免费开发者后台 <ExternalLink className="w-3 h-3" />
                    </a>{' '}
                    注册免费账号（邮箱即可，每月免费 1,000 次查询，覆盖东航/国航/南航/吉祥/春秋等国内航班）
                  </div>
                  <div>2. 复制控制台首页的 API Key 粘贴到下方并点「测试连接」</div>
                  <div className="text-muted">
                    * 不配 Key 时也可直接粘贴携程 / 飞猪 / 航旅纵横机票短信，依然能一键解析起降时间与机场！
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <label htmlFor="service-airlabs" className="block text-xs font-semibold text-foreground">
                  AirLabs API Key（推荐 · 每月 1000 次免费）
                </label>
                <div className="flex gap-2">
                  <Input
                    id="service-airlabs"
                    type="text"
                    value={airlabsKey}
                    onChange={(e) => setAirlabsKey(e.target.value)}
                    placeholder={
                      config.airlabsApiKeyConfigured
                        ? `已保存 ${config.airlabsApiKeyHint || ''}，留空则不修改`
                        : '粘贴 AirLabs API Key'
                    }
                    className="flex-1 min-w-0 px-3 text-xs font-mono"
                  />
                  <Button variant="primary" size="sm"
                    type="button"
                    isDisabled={testingFlight}
                    onPress={() => void handleTestFlight('airlabs')}
                    className="px-3.5 py-2 text-xs font-semibold shrink-0 min-w-0"
                  >
                    {testingFlight ? '测试中...' : '测试连接'}
                  </Button>
                </div>
              </div>

              <div className="space-y-2">
                <label htmlFor="service-aviationstack" className="block text-xs font-semibold text-ink-secondary">
                  备用：Aviationstack API Key（选填 · 每月 100 次免费）
                </label>
                <div className="flex gap-2">
                  <Input
                    id="service-aviationstack"
                    type="text"
                    value={avStackKey}
                    onChange={(e) => setAvStackKey(e.target.value)}
                    placeholder={
                      config.aviationstackKeyConfigured
                        ? `已保存 ${config.aviationstackKeyHint || ''}，留空则不修改`
                        : '选填：aviationstack.com 免费 Access Key'
                    }
                    className="flex-1 min-w-0 px-3 text-xs font-mono"
                  />
                  <Button variant="secondary" size="sm"
                    type="button"
                    isDisabled={testingFlight}
                    onPress={() => void handleTestFlight('aviationstack')}
                    className="px-3.5 py-2 text-xs font-semibold shrink-0 min-w-0"
                  >
                    测试
                  </Button>
                </div>
              </div>

              {flightTestResult && (
                <div
                  className={`flex items-start gap-2 p-3 rounded-xl text-xs leading-relaxed border ${
                    flightTestResult.ok
                      ? 'bg-emerald-500/8 border-transparent text-success-soft-foreground'
                      : 'bg-red-500/8 border-transparent text-red-800'
                  }`}
                >
                  {flightTestResult.ok ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-danger shrink-0 mt-0.5" />
                  )}
                  <span>{flightTestResult.text}</span>
                </div>
              )}
            </>
          ) : tab === 'cover' ? (
            <>
              <div className="bg-surface-secondary rounded-xl p-4 text-xs text-ink-secondary space-y-2 leading-relaxed">
                <div className="font-semibold text-sm text-foreground flex items-center gap-1.5">
                  <ImageIcon className="w-4 h-4 text-emerald-600" />
                  自动根据目的地获取城市封面图
                </div>
                <p>
                  系统按以下顺序自动匹配并缓存<strong>图片 URL</strong>（不存储图片文件，通过同源代理加速并兼容国内网络）：
                </p>
                <ol className="list-decimal list-inside space-y-1 text-foreground">
                  <li>
                    <strong>维基百科 / Wikimedia</strong>（默认免 Key，中国小众城市覆盖佳）
                  </li>
                  <li>
                    <strong>Unsplash</strong>（选填下方免费 Key，风景质感更统一）
                  </li>
                  <li>
                    <strong>高德 POI 景点图</strong>（自动复用已配置的高德 Web服务 Key）
                  </li>
                  <li>
                    <strong>内置插画兜底</strong>（全部未命中或加载失败时无缝回退）
                  </li>
                </ol>
              </div>

              <div className="space-y-2">
                <label htmlFor="service-unsplash" className="block text-xs font-semibold text-foreground">
                  Unsplash Access Key（选填 · Demo 每小时 50 次 / 正式 5000 次免费）
                </label>
                <div className="flex gap-2">
                  <Input
                    id="service-unsplash"
                    type="text"
                    value={unsplashKey}
                    onChange={(e) => setUnsplashKey(e.target.value)}
                    placeholder={
                      config.unsplashConfigured
                        ? `已保存 ${config.unsplashAccessKeyHint || ''}，留空则不修改`
                        : '粘贴 Unsplash Application Access Key（非 Secret Key）'
                    }
                    className="flex-1 min-w-0 px-3 text-xs font-mono"
                  />
                  <Button
                    variant="primary"
                    size="sm"
                    type="button"
                    isDisabled={testingUnsplash}
                    onPress={() => void handleTestUnsplash()}
                    className="px-3.5 py-2 text-xs font-semibold flex items-center gap-1.5 shrink-0 min-w-0"
                  >
                    {testingUnsplash ? <Spinner aria-label="加载中" className="w-3.5 h-3.5" /> : null}
                    测试连接
                  </Button>
                </div>
                <p className="text-[11px] text-muted">
                  可在{' '}
                  <a
                    href="https://unsplash.com/developers"
                    target="_blank"
                    rel="noreferrer"
                    className="text-accent underline inline-flex items-center gap-0.5"
                  >
                    Unsplash Developers <ExternalLink className="w-3 h-3" />
                  </a>{' '}
                  免费创建应用后获取 Access Key。留空则直接跳过并回退至高德 POI。
                </p>

                {unsplashTestResult && (
                  <div
                    className={`flex items-start gap-2 p-3 rounded-xl text-xs leading-relaxed border ${
                      unsplashTestResult.ok
                        ? 'bg-emerald-500/8 border-transparent text-success-soft-foreground'
                        : 'bg-red-500/8 border-transparent text-red-800'
                    }`}
                  >
                    {unsplashTestResult.ok ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 text-danger shrink-0 mt-0.5" />
                    )}
                    <span>{unsplashTestResult.text}</span>
                  </div>
                )}
              </div>
            </>
          ) : (
            <>
              <div className="bg-surface-secondary rounded-xl p-4 text-xs text-ink-secondary space-y-1.5 leading-relaxed">
                <div className="font-semibold text-sm text-foreground flex items-center gap-1.5">
                  <Bot className="w-4 h-4 text-violet-600" />
                  接入 LLM，让 AI 帮你补全每天的行程
                </div>
                <p>
                  支持任何兼容 <strong>OpenAI Responses API</strong>（<code>POST /responses</code>）的服务。请求由本机后端转发，<strong>api_key 只保存在本站数据库，不会回传到页面</strong>。
                </p>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="service-llm-url" className="block text-xs font-semibold text-foreground">
                  base_url（通常以 /v1 结尾）
                </label>
                <Input
                  id="service-llm-url"
                  type="text"
                  value={llmBaseUrl}
                  onChange={(e) => setLlmBaseUrl(e.target.value)}
                  placeholder="https://api.openai.com/v1"
                  className="w-full px-3 text-xs font-mono"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label htmlFor="service-llm-key" className="block text-xs font-semibold text-foreground">api_key</label>
                  {config.llmApiKeyConfigured && !clearLlmKey && (
                    <Button variant="danger-soft" size="sm"
                      type="button"
                      onPress={() => {
                        setClearLlmKey(true);
                        setLlmKeyInput('');
                      }}
                      className="text-[11px] text-danger hover:underline"
                    >
                      清除已保存的密钥
                    </Button>
                  )}
                </div>
                <Input
                  id="service-llm-key"
                  type="password"
                  autoComplete="off"
                  value={llmKeyInput}
                  onChange={(e) => {
                    setLlmKeyInput(e.target.value);
                    setClearLlmKey(false);
                  }}
                  placeholder={
                    clearLlmKey
                      ? '保存后将清除已保存的密钥'
                      : config.llmApiKeyConfigured
                      ? `已保存 ${config.llmApiKeyHint || ''}，留空则不修改`
                      : 'sk-...'
                  }
                  className="w-full px-3 text-xs font-mono"
                />
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="service-llm-model" className="block text-xs font-semibold text-foreground">模型</label>
                  <Button variant="secondary" size="sm"
                    type="button"
                    onPress={() => void handleLoadModels()}
                    isDisabled={loadingModels}
                    className="px-3 py-1.5 text-xs font-semibold flex items-center gap-1.5 min-w-0"
                  >
                    {loadingModels && <Spinner aria-label="加载中" className="w-3.5 h-3.5" />}
                    识别模型列表
                  </Button>
                </div>

                <Input
                  id="service-llm-model"
                  type="text"
                  value={llmModel}
                  onChange={(e) => setLlmModel(e.target.value)}
                  placeholder="点击上方「识别模型列表」选择，或直接手填模型名"
                  className="w-full px-3 text-xs font-mono"
                />

                {models.length > 0 && (
                  <div className="border border-hairline rounded-xl overflow-hidden">
                    <SearchField aria-label="筛选模型" value={modelFilter} onChange={setModelFilter}>
                      <SearchField.Group>
                        <SearchField.Input placeholder={`在 ${models.length} 个模型中筛选...`} className="text-xs" />
                        <SearchField.ClearButton aria-label="清空筛选" />
                      </SearchField.Group>
                    </SearchField>
                    <div className="max-h-40 overflow-y-auto divide-y divide-[#f1f3f6]">
                      {models
                        .filter((m) =>
                          m.toLowerCase().includes(modelFilter.trim().toLowerCase())
                        )
                        .map((m) => (
                          <Button variant="ghost" size="sm"
                            key={m}
                            type="button"
                            onPress={() => setLlmModel(m)}
                            className={`w-full h-auto justify-start rounded-none text-left px-3 py-1.5 text-xs font-mono cursor-pointer ${
                              llmModel === m
                                ? 'bg-accent/10 text-accent-soft-foreground font-semibold'
                                : 'hover:bg-surface-secondary text-ink-secondary'
                            }`}
                          >
                            {m}
                          </Button>
                        ))}
                    </div>
                  </div>
                )}

                <div className="flex items-center gap-2">
                  <Button variant="primary" size="sm"
                    type="button"
                    onPress={() => void handleTestLlm()}
                    isDisabled={testingLlm || !llmModel.trim()}
                    className="px-3 py-1.5 text-xs font-semibold flex items-center gap-1.5 min-w-0"
                  >
                    {testingLlm && <Spinner aria-label="加载中" className="w-3.5 h-3.5" />}
                    测试模型调用
                  </Button>
                  <span className="text-[11px] text-muted">
                    测试会真实调用一次 /responses（极少量 token）
                  </span>
                </div>

                {llmResult && (
                  <div
                    className={`flex items-start gap-2 p-3 rounded-xl text-xs leading-relaxed border ${
                      llmResult.ok
                        ? 'bg-emerald-500/8 border-transparent text-success-soft-foreground'
                        : 'bg-red-500/8 border-transparent text-red-800'
                    }`}
                  >
                    {llmResult.ok ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 text-danger shrink-0 mt-0.5" />
                    )}
                    <span>{llmResult.text}</span>
                  </div>
                )}
              </div>

              <div className="border-t border-separator pt-3 space-y-2">
                <div className="flex items-center justify-between">
                  <label htmlFor="service-qianfan-key" className="text-xs font-semibold text-foreground">
                    百度千帆搜索 API Key（选填）
                  </label>
                  {config.qianfanApiKeyConfigured && (
                    <Button variant="danger-soft" size="sm" type="button" className="text-[11px]"
                      onPress={() => { setClearQianfan(!clearQianfan); setQianfanKey(''); }}>
                      {clearQianfan ? '撤销清除' : '清除搜索密钥'}
                    </Button>
                  )}
                </div>
                <Input id="service-qianfan-key" type="password" autoComplete="off" value={qianfanKey}
                  onChange={e => { setQianfanKey(e.target.value); setClearQianfan(false); }}
                  placeholder={clearQianfan ? '保存后将关闭联网搜索' : config.qianfanApiKeyConfigured
                    ? `已保存 ${config.qianfanApiKeyHint}，留空则不修改` : '填写后开启助手联网搜索'}
                  className="w-full px-3 text-xs font-mono" />
                <p className="text-xs text-muted leading-relaxed">
                  所有成员共用额度。查攻略、找附近活动和巡检时会将搜索词发送给百度，可能产生费用。
                  <a href="https://cloud.baidu.com/doc/qianfan/s/nmweljpt3" target="_blank" rel="noreferrer"
                    className="text-accent underline">接入与计费说明</a>
                </p>
              </div>

              <div className="border-t border-separator pt-3 space-y-2">
                <h3 className="text-sm font-semibold text-foreground">Jev 账单分类（选填）</h3>
                <p className="text-xs text-muted leading-relaxed">
                  默认使用 TypeSafe 官方服务。自定义服务需兼容 System One API，系统会在基础地址后追加 /systemone。
                  更换地址时请重新填写或清除分类密钥。
                </p>
                <label htmlFor="service-jev-url" className="block text-xs font-semibold text-foreground">Jev base_url</label>
                <Input id="service-jev-url" type="url" autoComplete="off" value={jevBaseUrl}
                  onChange={e => setJevBaseUrl(e.target.value)} maxLength={2048}
                  className="w-full px-3 text-xs font-mono" />
                <label htmlFor="service-jev-model" className="block text-xs font-semibold text-foreground">Jev 模型名称</label>
                <Input id="service-jev-model" type="text" autoComplete="off" value={jevModel}
                  onChange={e => setJevModel(e.target.value)} maxLength={300}
                  className="w-full px-3 text-xs font-mono" />
                <div className="flex items-center justify-between">
                  <label htmlFor="service-jev-key" className="text-xs font-semibold text-foreground">
                    Jev API Key
                  </label>
                  {config.jevApiKeyConfigured && (
                    <Button variant="danger-soft" size="sm" type="button" className="text-[11px]"
                      onPress={() => { setClearJev(!clearJev); setJevKey(''); }}>
                      {clearJev ? '撤销清除' : '清除分类密钥'}
                    </Button>
                  )}
                </div>
                <Input id="service-jev-key" type="password" autoComplete="off" value={jevKey}
                  onChange={e => { setJevKey(e.target.value); setClearJev(false); }}
                  placeholder={clearJev ? '保存后将关闭自动分类' : config.jevApiKeyConfigured
                    ? `已保存 ${config.jevApiKeyHint}，留空则不修改` : '填写后开启账单自动分类'}
                  className="w-full px-3 text-xs font-mono" />
                <p className="text-xs text-muted leading-relaxed">
                  所有成员共用额度。导入微信、支付宝账单时会自动分类「其他」项目；也可在导入预览和费用账本中一键用 Jev 重新分类（仅发送脱敏后的商户、备注或地点名）。
                  <a href="https://console.typesafe.ai/" target="_blank" rel="noreferrer"
                    className="text-accent underline">获取 TypeSafe 密钥</a>
                </p>
                <div className="pt-1 space-y-1">
                  <Checkbox id="service-jev-images" isSelected={jevEnableImages}
                    onChange={setJevEnableImages} className="cursor-pointer">
                    <Checkbox.Content>
                      <Checkbox.Control><Checkbox.Indicator /></Checkbox.Control>
                      <span className="text-xs font-medium text-foreground">启用实验性图像与 Box 定位（Danger-Zone）</span>
                    </Checkbox.Content>
                  </Checkbox>
                  <p className="text-[11px] text-muted leading-relaxed pl-6">
                    开启后将在请求中携带 TypeSafe-Danger-Zone-Images 请求头，用于小票预筛与 Box 字段核对、城市封面实图评分（需 Jev 1.14+，网关不支持或失败时自动静默降级）。
                  </p>
                </div>
              </div>

              <div className="border-t border-[#f1f3f6] pt-3 space-y-2">
                <div className="text-xs font-semibold text-foreground">
                  AI 助手默认规划偏好
                  <span className="font-normal text-muted">
                    （也可在助手面板顶部修改）
                  </span>
                </div>
                <PlanPrefsForm value={planPrefs} onChange={setPlanPrefs} />
              </div>
            </>
          )}
        </div>

        <Modal.Footer className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <span className="text-xs text-muted">
            密钥仅保存在本站数据库，不会上传任何第三方（由后端转发调用）
          </span>
          <div className="flex justify-end gap-2.5 shrink-0">
            <Button variant="ghost" size="sm"
              type="button"
              onPress={onClose}
              className="px-4 py-2 text-sm text-ink-secondary hover:bg-surface-secondary min-w-0"
            >
              取消
            </Button>
            <Button variant="primary" size="sm"
              type="button"
              onPress={handleSave}
              isDisabled={saving}
              className="text-sm"
            >
              {saving ? '保存中…' : '保存并应用'}
            </Button>
          </div>
        </Modal.Footer>
    </>
  );
}
