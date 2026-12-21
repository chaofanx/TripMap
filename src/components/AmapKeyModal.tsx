import { Button, Input, toast } from '@heroui/react';
import { Modal } from '@/components/ui/Modal';
import type React from 'react';
import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  ExternalLink,
  KeyRound,
  Loader2,
  Map as MapIcon,
  Plane,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { AmapConfig, PlanPrefs } from '../types/trip';
import { DEFAULT_PLAN_PREFS } from '../types/trip';
import { testAmapWebServiceKey } from '../services/mapService';
import { testFlightApiKey } from '../services/flightService';
import { fetchLlmModels, testLlmConnection } from '../services/llmService';
import { PlanPrefsForm } from './PlanPrefsForm';

type KeyTab = 'amap' | 'flight' | 'llm';

interface AmapKeyModalProps {
  isOpen: boolean;
  initialTab?: KeyTab;
  config: AmapConfig;
  readOnly?: boolean;
  onClose: () => void;
  onSave: (cfg: AmapConfig) => Promise<void>;
}

export const AmapKeyModal: React.FC<AmapKeyModalProps> = ({
  isOpen,
  initialTab = 'amap',
  config,
  readOnly = false,
  onClose,
  onSave,
}) => {
  const [tab, setTab] = useState<KeyTab>(initialTab);
  const [wsKey, setWsKey] = useState(config.amapWebServiceKey || '');
  const [jsKey, setJsKey] = useState(config.amapJsKey || '');
  const [secCode, setSecCode] = useState(config.amapSecurityCode || '');
  const [airlabsKey, setAirlabsKey] = useState(config.airlabsApiKey || '');
  const [avStackKey, setAvStackKey] = useState(config.aviationstackKey || '');

  // LLM (OpenAI Responses compatible)
  const [llmBaseUrl, setLlmBaseUrl] = useState(config.llmBaseUrl || '');
  const [llmKeyInput, setLlmKeyInput] = useState('');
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

  useEffect(() => {
    if (isOpen) {
      setTab(initialTab);
      setWsKey(config.amapWebServiceKey || '');
      setJsKey(config.amapJsKey || '');
      setSecCode(config.amapSecurityCode || '');
      setAirlabsKey(config.airlabsApiKey || '');
      setAvStackKey(config.aviationstackKey || '');
      setLlmBaseUrl(config.llmBaseUrl || '');
      setLlmKeyInput('');
      setClearLlmKey(false);
      setLlmModel(config.llmModel || '');
      setModels([]);
      setModelFilter('');
      setLlmResult(null);
      setPlanPrefs(config.planPrefs || DEFAULT_PLAN_PREFS);
      setTestResult(null);
      setFlightTestResult(null);
    }
  }, [isOpen, initialTab, config]);

  if (!isOpen) return null;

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

  const handleSave = async () => {
    try {
      if (readOnly) {
        await onSave({
          ...config,
          planPrefs,
        });
        onClose();
        return;
      }
      await onSave({
        amapWebServiceKey: wsKey.trim(),
        amapJsKey: jsKey.trim(),
        amapSecurityCode: secCode.trim(),
        airlabsApiKey: airlabsKey.trim(),
        aviationstackKey: avStackKey.trim(),
        llmBaseUrl: llmBaseUrl.trim(),
        llmModel: llmModel.trim(),
        // Only sent when the user typed a new key; the server keeps the old one otherwise
        ...(llmKeyInput.trim() ? { llmApiKey: llmKeyInput.trim() } : {}),
        ...(clearLlmKey && !llmKeyInput.trim() ? { clearLlmApiKey: true } : {}),
        planPrefs,
      });
      onClose();
    } catch (err) {
      toast.danger(err instanceof Error ? err.message : '保存配置到数据库失败');
    }
  };

  if (readOnly) {
    const amapReady = Boolean(
      config.amapWebServiceConfigured || config.amapWebServiceKey || config.amapJsKey
    );
    const flightReady = Boolean(
      config.flightApiConfigured || config.airlabsApiKey || config.aviationstackKey
    );
    const llmReady = Boolean(config.llmApiKeyConfigured && config.llmModel);

    return (
      <Modal
        title="API 数据源"
        onDismiss={onClose}
        className="rounded-3xl w-full max-w-xl overflow-hidden"
      >
          <div className="flex items-center justify-between px-6 py-4 bg-white/35 border-b border-slate-900/[0.08]">
            <div className="flex items-center gap-2.5">
              <span className="w-8 h-8 rounded-xl bg-white/65 border border-white/80 flex items-center justify-center text-[#363b45]">
                <KeyRound className="w-4 h-4" />
              </span>
              <div>
                <h2 className="text-base font-bold text-[#16181d]">共享数据源与偏好</h2>
                <p className="text-[11px] text-[#5f6672]">
                  地图、航班与 AI 密钥由管理员统一配置共享
                </p>
              </div>
            </div>
            <Button variant="ghost" isIconOnly size="sm"
              type="button"
              aria-label="关闭"
              onPress={onClose}
              className="p-1.5 text-[#5f6672] hover:text-[#16181d] hover:bg-white/60 min-w-0"
            >
              <X className="w-4 h-4" />
            </Button>
          </div>

          <div className="p-6 space-y-4 max-h-[75vh] overflow-y-auto">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div className="rounded-2xl bg-white/50 border border-white/75 p-3 space-y-1">
                <div className="flex items-center gap-1.5 text-xs font-bold text-[#16181d]">
                  <MapIcon className="w-3.5 h-3.5 text-accent" />
                  高德地图
                </div>
                <div
                  className={`text-[11px] font-semibold ${
                    amapReady ? 'text-emerald-700' : 'text-amber-700'
                  }`}
                >
                  {amapReady ? '已连接共享服务' : '未配置（基础搜索）'}
                </div>
              </div>

              <div className="rounded-2xl bg-white/50 border border-white/75 p-3 space-y-1">
                <div className="flex items-center gap-1.5 text-xs font-bold text-[#16181d]">
                  <Bot className="w-3.5 h-3.5 text-accent" />
                  AI 排程
                </div>
                <div
                  className={`text-[11px] font-semibold truncate ${
                    llmReady ? 'text-emerald-700' : 'text-[#5f6672]'
                  }`}
                  title={config.llmModel || ''}
                >
                  {llmReady ? `已就绪 · ${config.llmModel}` : '管理员暂未开启'}
                </div>
              </div>

              <div className="rounded-2xl bg-white/50 border border-white/75 p-3 space-y-1">
                <div className="flex items-center gap-1.5 text-xs font-bold text-[#16181d]">
                  <Plane className="w-3.5 h-3.5 text-accent" />
                  航班查询
                </div>
                <div
                  className={`text-[11px] font-semibold ${
                    flightReady ? 'text-emerald-700' : 'text-[#5f6672]'
                  }`}
                >
                  {flightReady ? '已连接共享服务' : '未配置（支持手动/粘贴）'}
                </div>
              </div>
            </div>

            <div className="rounded-2xl bg-white/45 border border-white/75 p-4 space-y-2.5">
              <div className="text-xs font-bold text-[#16181d]">我的 AI 排程默认偏好</div>
              <PlanPrefsForm value={planPrefs} onChange={setPlanPrefs} />
            </div>
          </div>

          <div className="px-6 py-3.5 max-sm:pb-[calc(0.875rem+env(safe-area-inset-bottom,0px))] bg-white/30 border-t border-slate-900/[0.08] flex justify-end gap-2">
            <Button variant="secondary" size="sm"
              type="button"
              onPress={onClose}
              className="text-xs"
            >
              取消
            </Button>
            <Button variant="primary" size="sm"
              type="button"
              onPress={() => void handleSave()}
              className="text-xs"
            >
              保存我的偏好
            </Button>
          </div>
      </Modal>
    );
  }

  return (
    <Modal
      title="API 数据源"
      onDismiss={onClose}
      className="rounded-3xl w-full max-w-xl overflow-hidden"
    >
        <div className="flex items-center justify-between px-6 py-4 bg-white/35 border-b border-slate-900/[0.08]">
          <div className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-xl bg-white/65 border border-white/80 flex items-center justify-center text-[#363b45]">
              <KeyRound className="w-4 h-4" />
            </span>
            <h2 className="text-base font-bold text-[#16181d]">API 数据源配置</h2>
          </div>
          <Button variant="ghost" isIconOnly size="sm"
            type="button"
            aria-label="关闭"
            onPress={onClose}
            className="p-1.5 text-[#5f6672] hover:text-[#16181d] hover:bg-white/60 min-w-0"
          >
            <X className="w-4 h-4" />
          </Button>
        </div>

        {/* Segmented Tabs */}
        <div className="px-6 pt-3.5 pb-3 bg-white/20 border-b border-slate-900/[0.06]">
          <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-slate-900/[0.05]">
            <Button variant="ghost"
              type="button"
              onPress={() => setTab('amap')}
              className={`w-full min-w-0 h-auto min-h-8 py-1.5 px-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer ${
                tab === 'amap'
                  ? 'bg-white/90 text-[#16181d] shadow-2xs'
                  : 'text-[#5f6672] hover:text-[#16181d]'
              }`}
            >
              <MapIcon className="size-3.5 m-0" /> 高德地图
            </Button>
            <Button variant="ghost"
              type="button"
              onPress={() => setTab('flight')}
              className={`w-full min-w-0 h-auto min-h-8 py-1.5 px-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer ${
                tab === 'flight'
                  ? 'bg-white/90 text-[#16181d] shadow-2xs'
                  : 'text-[#5f6672] hover:text-[#16181d]'
              }`}
            >
              <Plane className="size-3.5 m-0" /> 航班时刻
            </Button>
            <Button variant="ghost"
              type="button"
              onPress={() => setTab('llm')}
              className={`w-full min-w-0 h-auto min-h-8 py-1.5 px-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer ${
                tab === 'llm'
                  ? 'bg-white/90 text-[#16181d] shadow-2xs'
                  : 'text-[#5f6672] hover:text-[#16181d]'
              }`}
            >
              <Bot className="size-3.5 m-0" /> LLM 模型
            </Button>
          </div>
        </div>

        <div className="p-6 space-y-5 max-h-[72vh] overflow-y-auto">
          {tab === 'amap' ? (
            <>
              <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 text-sm text-amber-900 space-y-2">
                <div className="font-semibold flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-amber-600 shrink-0" />
                  高德地图免费个人 Key（每天 5000 次调用）
                </div>
                <div className="bg-white/80 rounded-lg p-3 border border-amber-200/70 text-xs space-y-1.5 text-[#363b45]">
                  <div>
                    1. 打开{' '}
                    <a
                      href="https://console.amap.com/dev/key/app"
                      target="_blank"
                      rel="noreferrer"
                      className="text-orange-600 font-medium underline inline-flex items-center gap-0.5"
                    >
                      高德开放平台控制台 <ExternalLink className="w-3 h-3" />
                    </a>{' '}
                    → 创建新应用 → 添加 Key
                  </div>
                  <div>
                    2. 服务平台选择{' '}
                    <span className="px-1.5 py-0.5 rounded bg-orange-100 text-orange-800 font-bold">
                      Web服务
                    </span>
                    （只需复制 1 个 Key）
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <label className="block text-sm font-semibold text-[#16181d]">
                  高德「Web服务」Key（推荐）
                </label>
                <div className="flex gap-2">
                  <Input
                    type="text"
                    value={wsKey}
                    onChange={(e) => setWsKey(e.target.value)}
                    placeholder="粘贴 32 位高德 Web服务 Key"
                    className="flex-1 px-3.5 text-sm font-mono"
                  />
                  <Button variant="primary" size="sm"
                    type="button"
                    onPress={handleTestAmap}
                    isDisabled={testing}
                    className="px-4 py-2.5 bg-[#272b34] hover:bg-[#16181d] text-white text-sm font-medium flex items-center gap-1.5 shrink-0 min-w-0"
                  >
                    {testing ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                    测试连接
                  </Button>
                </div>

                {testResult && (
                  <div
                    className={`flex items-start gap-2 p-3 rounded-xl text-xs leading-relaxed border ${
                      testResult.ok
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                        : 'bg-red-50 border-red-200 text-red-800'
                    }`}
                  >
                    {testResult.ok ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                    )}
                    <span>{testResult.text}</span>
                  </div>
                )}
              </div>

              <div className="border-t border-[#f1f3f6] pt-3">
                <Button variant="ghost" size="sm"
                  type="button"
                  onPress={() => setShowAdvancedJs(!showAdvancedJs)}
                  className="text-xs text-[#5f6672] hover:text-[#16181d] underline"
                >
                  {showAdvancedJs
                    ? '收起「Web端 (JS API)」备用配置'
                    : '如果是「Web端 (JS API)」类型的 Key？点此填入'}
                </Button>

                {showAdvancedJs && (
                  <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3 bg-[#f7f8fa] p-3.5 rounded-xl border border-[#eceef2]">
                    <div>
                      <label className="block text-xs font-medium text-[#363b45] mb-1">
                        Web端 (JS API) Key
                      </label>
                      <Input
                        type="text"
                        value={jsKey}
                        onChange={(e) => setJsKey(e.target.value)}
                        placeholder="选填：JS API Key"
                        className="w-full px-3 text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#363b45] mb-1">
                        对应安全密钥 (jscode)
                      </label>
                      <Input
                        type="text"
                        value={secCode}
                        onChange={(e) => setSecCode(e.target.value)}
                        placeholder="选填：32 位安全密钥"
                        className="w-full px-3 text-xs font-mono"
                      />
                    </div>
                  </div>
                )}
              </div>
            </>
          ) : tab === 'flight' ? (
            <>
              <div className="bg-[#1a6dff]/[0.07] border border-[#1a6dff]/18 rounded-xl p-4 text-xs text-sky-950 space-y-2 leading-relaxed">
                <div className="font-bold text-sm flex items-center gap-1.5">
                  <Plane className="w-4 h-4 text-sky-600" />
                  仅凭航班号（如 MU5655）自动识别精准起降时间
                </div>
                <p>
                  国内航班时刻属于商业航空数据，填入以下任意一个<strong>免费开发者 API Key</strong>（无需绑卡，每月 1000 次免费额度）即可实现输入航班号直出起降时间与航站楼：
                </p>
                <div className="bg-white/85 rounded-lg p-3 border border-[#1a6dff]/18 space-y-1">
                  <div>
                    1. 打开{' '}
                    <a
                      href="https://airlabs.co/"
                      target="_blank"
                      rel="noreferrer"
                      className="text-sky-700 font-bold underline inline-flex items-center gap-0.5"
                    >
                      AirLabs 免费开发者后台 <ExternalLink className="w-3 h-3" />
                    </a>{' '}
                    注册免费账号（邮箱即可，每月免费 1,000 次查询，覆盖东航/国航/南航/吉祥/春秋等国内航班）
                  </div>
                  <div>2. 复制控制台首页的 API Key 粘贴到下方并点「测试连接」</div>
                  <div className="text-[#5f6672]">
                    * 不配 Key 时也可直接粘贴携程 / 飞猪 / 航旅纵横机票短信，依然能一键解析起降时间与机场！
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-bold text-[#16181d]">
                  AirLabs API Key（推荐 · 每月 1000 次免费）
                </label>
                <div className="flex gap-2">
                  <Input
                    type="text"
                    value={airlabsKey}
                    onChange={(e) => setAirlabsKey(e.target.value)}
                    placeholder="粘贴 AirLabs API Key"
                    className="flex-1 px-3 text-xs font-mono"
                  />
                  <Button variant="ghost" size="sm"
                    type="button"
                    isDisabled={testingFlight}
                    onPress={() => void handleTestFlight('airlabs')}
                    className="px-3.5 py-2 bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold shrink-0 min-w-0"
                  >
                    {testingFlight ? '测试中...' : '测试连接'}
                  </Button>
                </div>
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-bold text-[#363b45]">
                  备用：Aviationstack API Key（选填 · 每月 100 次免费）
                </label>
                <div className="flex gap-2">
                  <Input
                    type="text"
                    value={avStackKey}
                    onChange={(e) => setAvStackKey(e.target.value)}
                    placeholder="选填：aviationstack.com 免费 Access Key"
                    className="flex-1 px-3 text-xs font-mono"
                  />
                  <Button variant="ghost" size="sm"
                    type="button"
                    isDisabled={testingFlight}
                    onPress={() => void handleTestFlight('aviationstack')}
                    className="px-3.5 py-2 bg-slate-700 hover:bg-[#272b34] text-white text-xs font-bold shrink-0 min-w-0"
                  >
                    测试
                  </Button>
                </div>
              </div>

              {flightTestResult && (
                <div
                  className={`flex items-start gap-2 p-3 rounded-xl text-xs leading-relaxed border ${
                    flightTestResult.ok
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-red-50 border-red-200 text-red-800'
                  }`}
                >
                  {flightTestResult.ok ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  )}
                  <span>{flightTestResult.text}</span>
                </div>
              )}
            </>
          ) : (
            <>
              <div className="bg-violet-50 border border-violet-200 rounded-xl p-4 text-xs text-violet-950 space-y-1.5 leading-relaxed">
                <div className="font-bold text-sm flex items-center gap-1.5">
                  <Bot className="w-4 h-4 text-violet-600" />
                  接入 LLM，让 AI 帮你补全每天的行程
                </div>
                <p>
                  支持任何兼容 <strong>OpenAI Responses API</strong>（<code>POST /responses</code>）的服务。请求由本机后端转发，<strong>api_key 只保存在本站数据库，不会回传到页面</strong>。
                </p>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-[#16181d]">
                  base_url（通常以 /v1 结尾）
                </label>
                <Input
                  type="text"
                  value={llmBaseUrl}
                  onChange={(e) => setLlmBaseUrl(e.target.value)}
                  placeholder="https://api.openai.com/v1"
                  className="w-full px-3 text-xs font-mono"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="block text-xs font-bold text-[#16181d]">api_key</label>
                  {config.llmApiKeyConfigured && !clearLlmKey && (
                    <Button variant="danger-soft" size="sm"
                      type="button"
                      onPress={() => {
                        setClearLlmKey(true);
                        setLlmKeyInput('');
                      }}
                      className="text-[11px] text-red-600 hover:underline"
                    >
                      清除已保存的密钥
                    </Button>
                  )}
                </div>
                <Input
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
                  <label className="block text-xs font-bold text-[#16181d]">模型</label>
                  <Button variant="ghost" size="sm"
                    type="button"
                    onPress={() => void handleLoadModels()}
                    isDisabled={loadingModels}
                    className="px-3 py-1.5 bg-violet-600 hover:bg-violet-700 text-white text-xs font-bold flex items-center gap-1.5 min-w-0"
                  >
                    {loadingModels && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    识别模型列表
                  </Button>
                </div>

                <Input
                  type="text"
                  value={llmModel}
                  onChange={(e) => setLlmModel(e.target.value)}
                  placeholder="点击上方「识别模型列表」选择，或直接手填模型名"
                  className="w-full px-3 text-xs font-mono"
                />

                {models.length > 0 && (
                  <div className="border border-[#eceef2] rounded-xl overflow-hidden">
                    <Input
                      type="text"
                      value={modelFilter}
                      onChange={(e) => setModelFilter(e.target.value)}
                      placeholder={`在 ${models.length} 个模型中筛选...`}
                      className="w-full px-3 text-xs"
                    />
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
                            className={`w-full text-left px-3 py-1.5 text-xs font-mono cursor-pointer ${
                              llmModel === m
                                ? 'bg-violet-100 text-violet-900 font-bold'
                                : 'hover:bg-[#f7f8fa] text-[#363b45]'
                            }`}
                          >
                            {m}
                          </Button>
                        ))}
                    </div>
                  </div>
                )}

                <div className="flex items-center gap-2">
                  <Button variant="ghost" size="sm"
                    type="button"
                    onPress={() => void handleTestLlm()}
                    isDisabled={testingLlm || !llmModel.trim()}
                    className="px-3 py-1.5 bg-[#272b34] hover:bg-[#16181d] text-white text-xs font-bold flex items-center gap-1.5 min-w-0"
                  >
                    {testingLlm && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    测试模型调用
                  </Button>
                  <span className="text-[11px] text-[#5f6672]">
                    测试会真实调用一次 /responses（极少量 token）
                  </span>
                </div>

                {llmResult && (
                  <div
                    className={`flex items-start gap-2 p-3 rounded-xl text-xs leading-relaxed border ${
                      llmResult.ok
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                        : 'bg-red-50 border-red-200 text-red-800'
                    }`}
                  >
                    {llmResult.ok ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                    )}
                    <span>{llmResult.text}</span>
                  </div>
                )}
              </div>

              <div className="border-t border-[#f1f3f6] pt-3 space-y-2">
                <div className="text-xs font-bold text-[#16181d]">
                  AI 规划默认偏好
                  <span className="font-normal text-[#5f6672]">
                    （每次规划前仍可临时调整）
                  </span>
                </div>
                <PlanPrefsForm value={planPrefs} onChange={setPlanPrefs} />
              </div>
            </>
          )}
        </div>

        <div className="flex items-center justify-between px-6 py-4 max-sm:pb-[calc(1rem+env(safe-area-inset-bottom,0px))] bg-white/45 border-t border-white/70">
          <span className="text-xs text-[#5f6672]">
            密钥仅保存在本站数据库，不会上传任何第三方（由后端转发调用）
          </span>
          <div className="flex gap-2.5">
            <Button variant="ghost" size="sm"
              type="button"
              onPress={onClose}
              className="px-4 py-2 text-sm text-[#363b45] hover:bg-white/70 min-w-0"
            >
              取消
            </Button>
            <Button variant="primary" size="sm"
              type="button"
              onPress={handleSave}
              className="text-sm"
            >
              保存并应用
            </Button>
          </div>
        </div>
    </Modal>
  );
};
