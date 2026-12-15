/**
 * The only door to icons (Tabler Icons, MIT): every icon is named by what it means, so one meaning has one icon across the app.
 *
 * Rules: import icons only from here (a repo test fails on any other @tabler import); deep imports per icon keep the bundle small;
 * directional icons are mirrored in RTL; sizes come from the presets (bar 24, inline 20, badge 16, empty 48); colour is currentColor;
 * an icon is decorative (aria-hidden) and sits next to a word, except the few controls that may be icon-only with an aria-label.
 * Never: uses an icon alone for a status or an action whose meaning is not universal; gives two meanings the same icon.
 */
import type { ComponentType } from 'react';
import IconEqual from '@tabler/icons-react/icons/IconEqual';
import IconChevronLeft from '@tabler/icons-react/icons/IconChevronLeft';
import IconArrowBigUpLines from '@tabler/icons-react/icons/IconArrowBigUpLines';
import IconArrowBigDownLines from '@tabler/icons-react/icons/IconArrowBigDownLines';
import IconThumbUp from '@tabler/icons-react/icons/IconThumbUp';
import IconThumbDown from '@tabler/icons-react/icons/IconThumbDown';
import IconVersions from '@tabler/icons-react/icons/IconVersions';
import IconCircleMinus from '@tabler/icons-react/icons/IconCircleMinus';
import IconSend from '@tabler/icons-react/icons/IconSend';
import IconMessage2Question from '@tabler/icons-react/icons/IconMessage2Question';
import IconWallet from '@tabler/icons-react/icons/IconWallet';
import IconArrowsExchange from '@tabler/icons-react/icons/IconArrowsExchange';
import IconCategory2 from '@tabler/icons-react/icons/IconCategory2';
import IconSearch from '@tabler/icons-react/icons/IconSearch';
import IconRuler2 from '@tabler/icons-react/icons/IconRuler2';
import IconCar from '@tabler/icons-react/icons/IconCar';
import IconBox from '@tabler/icons-react/icons/IconBox';
import IconStairs from '@tabler/icons-react/icons/IconStairs';
import IconSwimming from '@tabler/icons-react/icons/IconSwimming';
import IconPhone from '@tabler/icons-react/icons/IconPhone';
import IconWritingSign from '@tabler/icons-react/icons/IconWritingSign';
import IconStar from '@tabler/icons-react/icons/IconStar';
import IconFileDescription from '@tabler/icons-react/icons/IconFileDescription';
import IconAlertTriangle from '@tabler/icons-react/icons/IconAlertTriangle';
import IconLibrary from '@tabler/icons-react/icons/IconLibrary';
import IconReportMoney from '@tabler/icons-react/icons/IconReportMoney';
import IconBell from '@tabler/icons-react/icons/IconBell';
import IconMessageCircle from '@tabler/icons-react/icons/IconMessageCircle';
import IconFileSpreadsheet from '@tabler/icons-react/icons/IconFileSpreadsheet';
import IconMinus from '@tabler/icons-react/icons/IconMinus';
import IconShoppingCart from '@tabler/icons-react/icons/IconShoppingCart';
import IconPlus from '@tabler/icons-react/icons/IconPlus';
import IconArrowBackUp from '@tabler/icons-react/icons/IconArrowBackUp';
import IconBuildingBank from '@tabler/icons-react/icons/IconBuildingBank';
import IconBuildingSkyscraper from '@tabler/icons-react/icons/IconBuildingSkyscraper';
import IconCalendarCheck from '@tabler/icons-react/icons/IconCalendarCheck';
import IconCash from '@tabler/icons-react/icons/IconCash';
import IconClipboardCheck from '@tabler/icons-react/icons/IconClipboardCheck';
import IconClipboardList from '@tabler/icons-react/icons/IconClipboardList';
import IconDots from '@tabler/icons-react/icons/IconDots';
import IconFolders from '@tabler/icons-react/icons/IconFolders';
import IconInbox from '@tabler/icons-react/icons/IconInbox';
import IconLayoutDashboard from '@tabler/icons-react/icons/IconLayoutDashboard';
import IconLogout from '@tabler/icons-react/icons/IconLogout';
import IconPalette from '@tabler/icons-react/icons/IconPalette';
import IconDeviceMobile from '@tabler/icons-react/icons/IconDeviceMobile';
import IconSun from '@tabler/icons-react/icons/IconSun';
import IconMoon from '@tabler/icons-react/icons/IconMoon';
import IconCheck from '@tabler/icons-react/icons/IconCheck';
import IconUpload from '@tabler/icons-react/icons/IconUpload';
import IconTrash from '@tabler/icons-react/icons/IconTrash';
import IconTypography from '@tabler/icons-react/icons/IconTypography';
import IconPhoto from '@tabler/icons-react/icons/IconPhoto';
import IconShieldLock from '@tabler/icons-react/icons/IconShieldLock';
import IconCircleCheck from '@tabler/icons-react/icons/IconCircleCheck';
import IconClockCheck from '@tabler/icons-react/icons/IconClockCheck';
import IconClock from '@tabler/icons-react/icons/IconClock';
import IconHourglassHigh from '@tabler/icons-react/icons/IconHourglassHigh';
import IconCircleX from '@tabler/icons-react/icons/IconCircleX';
import IconCircleDashed from '@tabler/icons-react/icons/IconCircleDashed';
import IconCloudUpload from '@tabler/icons-react/icons/IconCloudUpload';
import IconCloudOff from '@tabler/icons-react/icons/IconCloudOff';
import IconTruck from '@tabler/icons-react/icons/IconTruck';
import IconTool from '@tabler/icons-react/icons/IconTool';
import IconShieldCheck from '@tabler/icons-react/icons/IconShieldCheck';
import IconStairsUp from '@tabler/icons-react/icons/IconStairsUp';
import IconReceipt from '@tabler/icons-react/icons/IconReceipt';
import IconFileCertificate from '@tabler/icons-react/icons/IconFileCertificate';
import IconAdjustments from '@tabler/icons-react/icons/IconAdjustments';
import IconCalendarEvent from '@tabler/icons-react/icons/IconCalendarEvent';
import IconUserCheck from '@tabler/icons-react/icons/IconUserCheck';
import IconCamera from '@tabler/icons-react/icons/IconCamera';
import IconPackages from '@tabler/icons-react/icons/IconPackages';
import IconRefresh from '@tabler/icons-react/icons/IconRefresh';
import IconScale from '@tabler/icons-react/icons/IconScale';
import IconUserCog from '@tabler/icons-react/icons/IconUserCog';
import IconUsers from '@tabler/icons-react/icons/IconUsers';
import IconX from '@tabler/icons-react/icons/IconX';
import IconUser from '@tabler/icons-react/icons/IconUser';
import IconAsterisk from '@tabler/icons-react/icons/IconAsterisk';
import IconPercentage from '@tabler/icons-react/icons/IconPercentage';
import IconMapPin from '@tabler/icons-react/icons/IconMapPin';
import IconTag from '@tabler/icons-react/icons/IconTag';
import IconSignature from '@tabler/icons-react/icons/IconSignature';
import IconHash from '@tabler/icons-react/icons/IconHash';
import IconHistory from '@tabler/icons-react/icons/IconHistory';
import IconPlayerPause from '@tabler/icons-react/icons/IconPlayerPause';
import IconHandStop from '@tabler/icons-react/icons/IconHandStop';
import IconLock from '@tabler/icons-react/icons/IconLock';
import IconHelmet from '@tabler/icons-react/icons/IconHelmet';
import IconCoins from '@tabler/icons-react/icons/IconCoins';
import IconDownload from '@tabler/icons-react/icons/IconDownload';
import IconAward from '@tabler/icons-react/icons/IconAward';
import IconAlertOctagon from '@tabler/icons-react/icons/IconAlertOctagon';
import IconTrendingUp from '@tabler/icons-react/icons/IconTrendingUp';
import IconSettings from '@tabler/icons-react/icons/IconSettings';
import IconWall from '@tabler/icons-react/icons/IconWall';
import IconStack2 from '@tabler/icons-react/icons/IconStack2';
import IconElevator from '@tabler/icons-react/icons/IconElevator';
import IconDroplet from '@tabler/icons-react/icons/IconDroplet';
import IconBolt from '@tabler/icons-react/icons/IconBolt';
import IconDoor from '@tabler/icons-react/icons/IconDoor';
import IconPaint from '@tabler/icons-react/icons/IconPaint';
import IconBuildingCommunity from '@tabler/icons-react/icons/IconBuildingCommunity';
import IconHomeDollar from '@tabler/icons-react/icons/IconHomeDollar';
import IconTemplate from '@tabler/icons-react/icons/IconTemplate';
import IconHome from '@tabler/icons-react/icons/IconHome';
import IconHome2 from '@tabler/icons-react/icons/IconHome2';
import IconUserCircle from '@tabler/icons-react/icons/IconUserCircle';
import IconKey from '@tabler/icons-react/icons/IconKey';
import IconReplace from '@tabler/icons-react/icons/IconReplace';
import IconChartPie from '@tabler/icons-react/icons/IconChartPie';
import IconCarSuv from '@tabler/icons-react/icons/IconCarSuv';
import IconCoin from '@tabler/icons-react/icons/IconCoin';
import IconCurrencyDollar from '@tabler/icons-react/icons/IconCurrencyDollar';
import IconPackage from '@tabler/icons-react/icons/IconPackage';
import IconBulldozer from '@tabler/icons-react/icons/IconBulldozer';
import IconReceipt2 from '@tabler/icons-react/icons/IconReceipt2';
import IconListDetails from '@tabler/icons-react/icons/IconListDetails';
import IconPaperclip from '@tabler/icons-react/icons/IconPaperclip';
import IconMap from '@tabler/icons-react/icons/IconMap';
import IconCurrentLocation from '@tabler/icons-react/icons/IconCurrentLocation';
import IconZoomIn from '@tabler/icons-react/icons/IconZoomIn';
import IconZoomOut from '@tabler/icons-react/icons/IconZoomOut';

type TablerIcon = ComponentType<{ size?: number; stroke?: number; className?: string; 'aria-hidden'?: boolean }>;

/** Meaning → icon. Add a meaning here before using it; never reuse an icon for a second meaning. */
const ICONS = {
  today: IconCalendarCheck,
  dashboard: IconLayoutDashboard,
  cases: IconFolders,
  needs: IconClipboardList,
  requests: IconInbox,
  parties: IconUsers,
  review: IconClipboardCheck,
  projects: IconBuildingSkyscraper,
  catalog: IconPackages,
  disputes: IconScale,
  liquidity: IconCash,
  investors: IconBuildingBank,
  users: IconUserCog,
  settings: IconSettings,
  updates: IconRefresh,
  more: IconDots,
  logout: IconLogout,
  undo: IconArrowBackUp,
  close: IconX,
  late: IconAlertTriangle,
  done: IconCircleCheck,
  onTrack: IconClockCheck,
  nearDue: IconClock,
  waiting: IconHourglassHigh,
  rejected: IconCircleX,
  open: IconCircleDashed,
  queued: IconCloudUpload,
  offline: IconCloudOff,
  kindGoods: IconTruck,
  kindService: IconTool,
  kindWarranty: IconShieldCheck,
  kindProgress: IconStairsUp,
  kindPayment: IconReceipt,
  kindTransfer: IconFileCertificate,
  kindCorrective: IconAdjustments,
  due: IconCalendarEvent,
  approver: IconUserCheck,
  camera: IconCamera,
  appearance: IconPalette,
  themeSystem: IconDeviceMobile,
  themeLight: IconSun,
  themeDark: IconMoon,
  selected: IconCheck,
  add: IconPlus,
  minus: IconMinus,
  cart: IconShoppingCart,
  contracts: IconLibrary,
  prices: IconReportMoney,
  notifications: IconBell,
  bale: IconMessageCircle,
  excel: IconFileSpreadsheet,
  upload: IconUpload,
  remove: IconTrash,
  font: IconTypography,
  logo: IconPhoto,
  roles: IconShieldLock,
  person: IconUser,
  required: IconAsterisk,
  share: IconPercentage,
  place: IconMapPin,
  category: IconTag,
  signed: IconSignature,
  regNo: IconHash,
  when: IconHistory,
  onHold: IconPlayerPause,
  blocked: IconHandStop,
  locked: IconLock,
  builder: IconHelmet,
  value: IconCoins,
  download: IconDownload,
  tier: IconAward,
  warning: IconAlertOctagon,
  income: IconTrendingUp,
  priceFair: IconEqual,
  priceHigh: IconArrowBigUpLines,
  priceLow: IconArrowBigDownLines,
  liked: IconThumbUp,
  openDetail: IconChevronLeft,
  declined: IconThumbDown,
  newVersion: IconVersions,
  withdraw: IconCircleMinus,
  send: IconSend,
  ask: IconMessage2Question,
  payCash: IconWallet,
  payBarter: IconArrowsExchange,
  otherItem: IconCategory2,
  search: IconSearch,
  unit: IconRuler2,
  parking: IconCar,
  storage: IconBox,
  floor: IconStairs,
  amenity: IconSwimming,
  phone: IconPhone,
  signParty: IconWritingSign,
  score: IconStar,
  agreement: IconFileDescription,
  assetOffer: IconHomeDollar,
  bundle: IconTemplate,
  catBasics: IconWall,
  catSteel: IconStack2,
  catElevator: IconElevator,
  catMechanical: IconDroplet,
  catElectrical: IconBolt,
  catDoors: IconDoor,
  catFinish: IconPaint,
  famRealEstate: IconHome,
  home: IconHome2,
  account: IconUserCircle,
  password: IconKey,
  replace: IconReplace,
  map: IconMap,
  myLocation: IconCurrentLocation,
  zoomIn: IconZoomIn,
  zoomOut: IconZoomOut,
  famShare: IconChartPie,
  famVehicle: IconCarSuv,
  famMetal: IconCoin,
  famCurrency: IconCurrencyDollar,
  famCommodity: IconPackage,
  famEquipment: IconBulldozer,
  famReceivable: IconReceipt2,
  assetTypes: IconListDetails,
  attachment: IconPaperclip,
  catFacade: IconBuildingCommunity,
} satisfies Record<string, TablerIcon>;

export type IconName = keyof typeof ICONS;

/** Icons that point a direction and must face the other way in a right-to-left page. */
const MIRROR = new Set<IconName>(['logout', 'undo']);

const SIZES = { bar: [24, 1.75], inline: [20, 2], badge: [16, 2], empty: [48, 1.5] } as const;

export function Icon(props: { of: IconName; size?: keyof typeof SIZES; className?: string }) {
  const C = ICONS[props.of] as TablerIcon;
  const [px, stroke] = SIZES[props.size ?? 'inline'];
  const cls = [MIRROR.has(props.of) ? '-scale-x-100' : '', 'shrink-0', props.className ?? ''].filter(Boolean).join(' ');
  return <C size={px} stroke={stroke} className={cls} aria-hidden />;
}
