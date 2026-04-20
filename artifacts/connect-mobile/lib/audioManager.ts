import { Audio } from "expo-av";

type StopFn = () => Promise<void>;

let currentStopFn: StopFn | null = null;
let currentId: string | null = null;

export const audioManager = {
  register(id: string, stopFn: StopFn): void {
    currentStopFn = stopFn;
    currentId = id;
  },

  async requestPlay(id: string, stopFn: StopFn): Promise<boolean> {
    if (currentId && currentId !== id && currentStopFn) {
      try {
        await currentStopFn();
      } catch {}
    }
    currentStopFn = stopFn;
    currentId = id;
    return true;
  },

  unregister(id: string): void {
    if (currentId === id) {
      currentStopFn = null;
      currentId = null;
    }
  },

  isCurrentlyPlaying(id: string): boolean {
    return currentId === id;
  },

  getCurrentStopFn(): StopFn | null {
    return currentStopFn;
  },
};

let receiveSound: Audio.Sound | null = null;
let sendSound: Audio.Sound | null = null;

export async function playNotificationSound(): Promise<void> {
  try {
    // Don't change allowsRecordingIOS here — switching audio category fights with
    // an in-progress voice recording. The notification chime is short and fine
    // playing through whatever the current category is.
    await Audio.setAudioModeAsync({ playsInSilentModeIOS: false });
    if (receiveSound) {
      await receiveSound.stopAsync();
      await receiveSound.setPositionAsync(0);
      await receiveSound.playAsync();
      return;
    }
    const { sound } = await Audio.Sound.createAsync(
      require("../assets/receive.mp3"),
      { shouldPlay: true, volume: 1.0 }
    );
    receiveSound = sound;
    sound.setOnPlaybackStatusUpdate((status) => {
      if (status.isLoaded && status.didJustFinish) {
        sound.setPositionAsync(0);
      }
    });
  } catch {}
}

export async function playSendSound(): Promise<void> {
  try {
    // Don't change allowsRecordingIOS here — switching audio category fights with
    // an in-progress voice recording. The send chime is short and fine playing
    // through whatever the current category is.
    await Audio.setAudioModeAsync({ playsInSilentModeIOS: false });
    if (sendSound) {
      await sendSound.stopAsync();
      await sendSound.setPositionAsync(0);
      await sendSound.playAsync();
      return;
    }
    const { sound } = await Audio.Sound.createAsync(
      require("../assets/send.mp3"),
      { shouldPlay: true, volume: 1.0 }
    );
    sendSound = sound;
    sound.setOnPlaybackStatusUpdate((status) => {
      if (status.isLoaded && status.didJustFinish) {
        sound.setPositionAsync(0);
      }
    });
  } catch {}
}
