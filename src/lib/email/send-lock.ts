export type SendLock = {
  current: boolean;
};

export const beginSend = (lock: SendLock) => {
  if (lock.current) {
    return false;
  }

  lock.current = true;
  return true;
};

export const endSend = (lock: SendLock) => {
  lock.current = false;
};
