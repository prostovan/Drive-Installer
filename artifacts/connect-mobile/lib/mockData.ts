export type User = {
  id: number;
  firstName: string;
  lastName?: string;
  username?: string;
  bio?: string;
  avatarUrl?: string;
  isOnline: boolean;
  lastSeen?: string;
  phone: string;
};

export type Message = {
  id: number;
  chatId: number;
  senderId: number;
  sender?: User;
  content?: string;
  type: "text" | "image" | "video" | "audio" | "document" | "sticker" | "gif";
  mediaUrl?: string;
  replyToId?: number;
  replyTo?: Message;
  isEdited: boolean;
  isDeleted: boolean;
  status: "sent" | "delivered" | "read";
  reactions?: { emoji: string; userId: number; count: number }[];
  createdAt: string;
  updatedAt: string;
};

export type ChatMember = {
  id: number;
  chatId: number;
  userId: number;
  role: "member" | "admin" | "owner";
  user: User;
  joinedAt: string;
};

export type Chat = {
  id: number;
  type: "direct" | "group" | "channel";
  name?: string;
  description?: string;
  avatarUrl?: string;
  isPinned: boolean;
  isArchived: boolean;
  unreadCount: number;
  lastMessage?: Message;
  members?: ChatMember[];
  createdAt: string;
  updatedAt: string;
};

export type Call = {
  id: number;
  callerId: number;
  receiverId: number;
  caller?: User;
  receiver?: User;
  type: "audio" | "video";
  status: "missed" | "answered" | "declined" | "ongoing";
  duration?: number;
  startedAt?: string;
  endedAt?: string;
  createdAt: string;
};

const now = new Date();
const ago = (minutes: number) => new Date(now.getTime() - minutes * 60000).toISOString();

export const CURRENT_USER: User = {
  id: 1,
  firstName: "Алекс",
  lastName: "Иванов",
  username: "alex_ivanov",
  bio: "Frontend разработчик",
  isOnline: true,
  phone: "+1234567890",
};

export const DEMO_USERS: User[] = [
  CURRENT_USER,
  { id: 2, firstName: "Мария", lastName: "Петрова", username: "masha_p", bio: "Дизайнер UX/UI", isOnline: false, lastSeen: ago(15), phone: "+0987654321" },
  { id: 3, firstName: "Дмитрий", lastName: "Сидоров", username: "dima_s", bio: "Менеджер проектов", isOnline: true, phone: "+1122334455" },
  { id: 4, firstName: "Анна", lastName: "Козлова", username: "anna_k", bio: "Маркетолог", isOnline: false, lastSeen: ago(120), phone: "+9988776655" },
  { id: 5, firstName: "Иван", lastName: "Новиков", username: "ivan_n", bio: "Backend разработчик", isOnline: true, phone: "+5544332211" },
];

export const DEMO_CHATS: Chat[] = [
  {
    id: 1,
    type: "direct",
    isPinned: true,
    isArchived: false,
    unreadCount: 2,
    members: [
      { id: 1, chatId: 1, userId: 1, role: "owner", user: CURRENT_USER, joinedAt: ago(10000) },
      { id: 2, chatId: 1, userId: 2, role: "member", user: DEMO_USERS[1], joinedAt: ago(10000) },
    ],
    lastMessage: {
      id: 4, chatId: 1, senderId: 2, sender: DEMO_USERS[1],
      content: "Это мессенджер Connect, похожий на Telegram!", type: "text",
      isEdited: false, isDeleted: false, status: "delivered",
      createdAt: ago(30), updatedAt: ago(30),
    },
    createdAt: ago(10000),
    updatedAt: ago(30),
  },
  {
    id: 2,
    type: "direct",
    isPinned: false,
    isArchived: false,
    unreadCount: 0,
    members: [
      { id: 3, chatId: 2, userId: 1, role: "owner", user: CURRENT_USER, joinedAt: ago(10000) },
      { id: 4, chatId: 2, userId: 3, role: "member", user: DEMO_USERS[2], joinedAt: ago(10000) },
    ],
    lastMessage: {
      id: 6, chatId: 2, senderId: 1, sender: CURRENT_USER,
      content: "Да, буду через 5 минут!", type: "text",
      isEdited: false, isDeleted: false, status: "read",
      createdAt: ago(175), updatedAt: ago(175),
    },
    createdAt: ago(10000),
    updatedAt: ago(175),
  },
  {
    id: 3,
    type: "group",
    name: "Команда разработки",
    isPinned: false,
    isArchived: false,
    unreadCount: 5,
    members: [
      { id: 5, chatId: 3, userId: 1, role: "owner", user: CURRENT_USER, joinedAt: ago(10000) },
      { id: 6, chatId: 3, userId: 2, role: "member", user: DEMO_USERS[1], joinedAt: ago(10000) },
      { id: 7, chatId: 3, userId: 3, role: "admin", user: DEMO_USERS[2], joinedAt: ago(10000) },
      { id: 8, chatId: 3, userId: 4, role: "member", user: DEMO_USERS[3], joinedAt: ago(10000) },
    ],
    lastMessage: {
      id: 9, chatId: 3, senderId: 1, sender: CURRENT_USER,
      content: "Встретимся завтра и всё обсудим", type: "text",
      isEdited: false, isDeleted: false, status: "delivered",
      createdAt: ago(1320), updatedAt: ago(1320),
    },
    createdAt: ago(10000),
    updatedAt: ago(1320),
  },
  {
    id: 4,
    type: "channel",
    name: "Новости технологий",
    isPinned: false,
    isArchived: false,
    unreadCount: 1,
    members: [
      { id: 9, chatId: 4, userId: 1, role: "member", user: CURRENT_USER, joinedAt: ago(10000) },
      { id: 10, chatId: 4, userId: 5, role: "owner", user: DEMO_USERS[4], joinedAt: ago(10000) },
    ],
    lastMessage: {
      id: 11, chatId: 4, senderId: 5, sender: DEMO_USERS[4],
      content: "Новые возможности для разработчиков мобильных приложений", type: "text",
      isEdited: false, isDeleted: false, status: "read",
      createdAt: ago(240), updatedAt: ago(240),
    },
    createdAt: ago(10000),
    updatedAt: ago(240),
  },
];

export const DEMO_MESSAGES: Record<number, Message[]> = {
  1: [
    { id: 1, chatId: 1, senderId: 2, sender: DEMO_USERS[1], content: "Привет! Как дела?", type: "text", isEdited: false, isDeleted: false, status: "read", createdAt: ago(120), updatedAt: ago(120) },
    { id: 2, chatId: 1, senderId: 1, sender: CURRENT_USER, content: "Всё отлично, спасибо! Работаю над новым проектом.", type: "text", isEdited: false, isDeleted: false, status: "read", createdAt: ago(110), updatedAt: ago(110) },
    { id: 3, chatId: 1, senderId: 2, sender: DEMO_USERS[1], content: "Звучит интересно! Расскажи подробнее 😊", type: "text", isEdited: false, isDeleted: false, status: "read", createdAt: ago(105), updatedAt: ago(105) },
    { id: 4, chatId: 1, senderId: 1, sender: CURRENT_USER, content: "Это мессенджер Connect, похожий на Telegram!", type: "text", isEdited: false, isDeleted: false, status: "delivered", createdAt: ago(30), updatedAt: ago(30) },
  ],
  2: [
    { id: 5, chatId: 2, senderId: 3, sender: DEMO_USERS[2], content: "Привет! Готов к митингу?", type: "text", isEdited: false, isDeleted: false, status: "read", createdAt: ago(180), updatedAt: ago(180) },
    { id: 6, chatId: 2, senderId: 1, sender: CURRENT_USER, content: "Да, буду через 5 минут!", type: "text", isEdited: false, isDeleted: false, status: "read", createdAt: ago(175), updatedAt: ago(175) },
  ],
  3: [
    { id: 7, chatId: 3, senderId: 3, sender: DEMO_USERS[2], content: "Коллеги, есть ли у кого вопросы по задаче?", type: "text", isEdited: false, isDeleted: false, status: "read", createdAt: ago(1440), updatedAt: ago(1440) },
    { id: 8, chatId: 3, senderId: 2, sender: DEMO_USERS[1], content: "Нужно уточнить требования по API", type: "text", isEdited: false, isDeleted: false, status: "read", createdAt: ago(1380), updatedAt: ago(1380) },
    { id: 9, chatId: 3, senderId: 1, sender: CURRENT_USER, content: "Встретимся завтра и всё обсудим", type: "text", isEdited: false, isDeleted: false, status: "delivered", createdAt: ago(1320), updatedAt: ago(1320) },
  ],
  4: [
    { id: 10, chatId: 4, senderId: 5, sender: DEMO_USERS[4], content: "Apple выпустила iOS 26 с поддержкой liquid glass!", type: "text", isEdited: false, isDeleted: false, status: "read", createdAt: ago(300), updatedAt: ago(300) },
    { id: 11, chatId: 4, senderId: 5, sender: DEMO_USERS[4], content: "Новые возможности для разработчиков мобильных приложений", type: "text", isEdited: false, isDeleted: false, status: "read", createdAt: ago(240), updatedAt: ago(240) },
  ],
};

export const DEMO_CALLS: Call[] = [
  { id: 1, callerId: 2, receiverId: 1, caller: DEMO_USERS[1], receiver: CURRENT_USER, type: "audio", status: "answered", duration: 185, startedAt: ago(1440), endedAt: ago(1437), createdAt: ago(1440) },
  { id: 2, callerId: 1, receiverId: 3, caller: CURRENT_USER, receiver: DEMO_USERS[2], type: "video", status: "missed", createdAt: ago(2880) },
  { id: 3, callerId: 3, receiverId: 1, caller: DEMO_USERS[2], receiver: CURRENT_USER, type: "audio", status: "answered", duration: 420, startedAt: ago(4320), endedAt: ago(4313), createdAt: ago(4320) },
];
