import AsyncStorage from "@react-native-async-storage/async-storage";
import { ApiUser } from "./api";

const ACCOUNTS_KEY = "connect_saved_accounts";

export type SavedAccount = {
  token: string;
  user: ApiUser;
};

export async function getSavedAccounts(): Promise<SavedAccount[]> {
  try {
    const raw = await AsyncStorage.getItem(ACCOUNTS_KEY);
    return raw ? (JSON.parse(raw) as SavedAccount[]) : [];
  } catch {
    return [];
  }
}

export async function upsertSavedAccount(account: SavedAccount): Promise<void> {
  const all = await getSavedAccounts();
  const idx = all.findIndex(a => a.user.id === account.user.id);
  if (idx >= 0) all[idx] = account;
  else all.push(account);
  await AsyncStorage.setItem(ACCOUNTS_KEY, JSON.stringify(all));
}

export async function removeSavedAccount(userId: number): Promise<void> {
  const all = await getSavedAccounts();
  await AsyncStorage.setItem(ACCOUNTS_KEY, JSON.stringify(all.filter(a => a.user.id !== userId)));
}

export async function clearSavedAccounts(): Promise<void> {
  await AsyncStorage.removeItem(ACCOUNTS_KEY);
}
