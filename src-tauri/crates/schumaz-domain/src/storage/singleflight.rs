use std::collections::HashMap;
use std::future::Future;
use std::hash::Hash;
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};
use tokio::sync::watch;

const MAX_SINGLEFLIGHT_RETRIES: usize = 4;

struct InFlightEntry<V> {
    id: u64,
    tx: watch::Sender<Option<V>>,
}

/// Coalesces concurrent asynchronous requests for the same key `K` into a single execution.
pub struct Singleflight<K, V> {
    next_id: AtomicU64,
    in_flight: Mutex<HashMap<K, InFlightEntry<V>>>,
}

impl<K, V> Default for Singleflight<K, V> {
    fn default() -> Self {
        Self::new()
    }
}

pub enum FlightStep<'a, K, V>
where
    K: Eq + Hash + Clone,
{
    Lead(InFlightGuard<'a, K, V>),
    Wait(watch::Receiver<Option<V>>),
}

pub struct InFlightGuard<'a, K, V>
where
    K: Eq + Hash + Clone,
{
    flight: &'a Singleflight<K, V>,
    key: K,
    id: u64,
    tx: watch::Sender<Option<V>>,
    completed: bool,
}

impl<K, V> Drop for InFlightGuard<'_, K, V>
where
    K: Eq + Hash + Clone,
{
    fn drop(&mut self) {
        if !self.completed {
            self.flight.remove_if_matches(&self.key, self.id);
        }
    }
}

impl<K, V> InFlightGuard<'_, K, V>
where
    K: Eq + Hash + Clone,
{
    pub fn complete(self, value: V) {
        self.complete_with(|| value);
    }

    /// Removes the in-flight key before checking subscribers and skips invoking `f`
    /// when no waiters remain subscribed (`receiver_count() == 0`).
    pub fn complete_with(mut self, f: impl FnOnce() -> V) {
        self.flight.remove_if_matches(&self.key, self.id);
        self.completed = true;
        if self.tx.receiver_count() > 0 {
            let _ = self.tx.send(Some(f()));
        }
    }
}

impl<K, V> Singleflight<K, V> {
    pub fn new() -> Self {
        Self {
            next_id: AtomicU64::new(0),
            in_flight: Mutex::new(HashMap::new()),
        }
    }
}

impl<K, V> Singleflight<K, V>
where
    K: Eq + Hash + Clone,
{
    fn remove_if_matches(&self, key: &K, id: u64) {
        let mut guard = self
            .in_flight
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if guard.get(key).is_some_and(|entry| entry.id == id) {
            guard.remove(key);
        }
    }
}

impl<K, V> Singleflight<K, V>
where
    K: Eq + Hash + Clone,
    V: Clone,
{
    pub fn acquire_or_subscribe(&self, key: &K) -> FlightStep<'_, K, V> {
        let mut guard = self
            .in_flight
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if let Some(existing) = guard.get(key) {
            return FlightStep::Wait(existing.tx.subscribe());
        }

        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let (tx, _rx) = watch::channel(None);
        guard.insert(key.clone(), InFlightEntry { id, tx: tx.clone() });
        FlightStep::Lead(InFlightGuard {
            flight: self,
            key: key.clone(),
            id,
            tx,
            completed: false,
        })
    }

    /// Executes `work` as the singleflight leader for `key`, or awaits the in-flight leader's result.
    pub async fn run<F, Fut>(&self, key: K, mut work: F) -> V
    where
        F: FnMut() -> Fut,
        Fut: Future<Output = V>,
    {
        for _ in 0..MAX_SINGLEFLIGHT_RETRIES {
            match self.acquire_or_subscribe(&key) {
                FlightStep::Lead(guard) => {
                    let result = work().await;
                    guard.complete_with(|| result.clone());
                    return result;
                }
                FlightStep::Wait(mut rx) => loop {
                    if let Some(val) = rx.borrow_and_update().clone() {
                        return val;
                    }
                    if rx.changed().await.is_err() {
                        break;
                    }
                },
            }
        }
        work().await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;
    use std::sync::atomic::AtomicUsize;

    #[tokio::test]
    async fn test_singleflight_coalesces_concurrent_same_key_and_separates_distinct_keys() {
        let flight = Arc::new(Singleflight::<String, Result<i32, String>>::new());
        let calls_a = Arc::new(AtomicUsize::new(0));
        let calls_b = Arc::new(AtomicUsize::new(0));

        let mut handles = Vec::new();
        for _ in 0..5 {
            let f = Arc::clone(&flight);
            let c = Arc::clone(&calls_a);
            handles.push(tokio::spawn(async move {
                f.run("key-a".to_string(), || {
                    let c = Arc::clone(&c);
                    async move {
                        c.fetch_add(1, Ordering::SeqCst);
                        tokio::time::sleep(std::time::Duration::from_millis(30)).await;
                        Ok(42)
                    }
                })
                .await
            }));
        }
        {
            let f = Arc::clone(&flight);
            let c = Arc::clone(&calls_b);
            handles.push(tokio::spawn(async move {
                f.run("key-b".to_string(), || {
                    let c = Arc::clone(&c);
                    async move {
                        c.fetch_add(1, Ordering::SeqCst);
                        Ok(99)
                    }
                })
                .await
            }));
        }

        let mut results = Vec::new();
        for h in handles {
            results.push(h.await.unwrap());
        }
        assert_eq!(calls_a.load(Ordering::SeqCst), 1);
        assert_eq!(calls_b.load(Ordering::SeqCst), 1);
        assert_eq!(results[..5], vec![Ok(42); 5]);
        assert_eq!(results[5], Ok(99));
    }

    #[test]
    fn test_complete_with_skips_closure_without_active_waiters_and_runs_once_with_waiter() {
        let flight = Singleflight::<String, i32>::new();
        let key = "k".to_string();

        // 1. No waiters subscribed: key is removed and closure is never invoked.
        let calls = AtomicUsize::new(0);
        let FlightStep::Lead(guard) = flight.acquire_or_subscribe(&key) else {
            panic!("expected leader for empty key");
        };
        guard.complete_with(|| {
            calls.fetch_add(1, Ordering::SeqCst);
            10
        });
        assert_eq!(calls.load(Ordering::SeqCst), 0);

        // 2. Waiter subscribed and dropped before completion: closure is skipped.
        let FlightStep::Lead(guard) = flight.acquire_or_subscribe(&key) else {
            panic!("expected leader after previous key removal");
        };
        let FlightStep::Wait(rx) = flight.acquire_or_subscribe(&key) else {
            panic!("expected waiter while key is in-flight");
        };
        drop(rx);
        guard.complete_with(|| {
            calls.fetch_add(1, Ordering::SeqCst);
            20
        });
        assert_eq!(calls.load(Ordering::SeqCst), 0);

        // 3. Active waiter subscribed: closure runs once and delivers value.
        let FlightStep::Lead(guard) = flight.acquire_or_subscribe(&key) else {
            panic!("expected leader after second completion");
        };
        let FlightStep::Wait(mut rx) = flight.acquire_or_subscribe(&key) else {
            panic!("expected waiter");
        };
        guard.complete_with(|| {
            calls.fetch_add(1, Ordering::SeqCst);
            42
        });
        assert_eq!(calls.load(Ordering::SeqCst), 1);
        assert_eq!(*rx.borrow_and_update(), Some(42));
        assert!(matches!(
            flight.acquire_or_subscribe(&key),
            FlightStep::Lead(_)
        ));
    }

    #[derive(Debug)]
    struct CountedValue {
        value: i32,
        clones: Arc<AtomicUsize>,
    }

    impl Clone for CountedValue {
        fn clone(&self) -> Self {
            self.clones.fetch_add(1, Ordering::SeqCst);
            Self {
                value: self.value,
                clones: Arc::clone(&self.clones),
            }
        }
    }

    #[tokio::test]
    async fn test_singleflight_run_skips_clone_without_waiters_and_shares_with_waiter() {
        let flight = Arc::new(Singleflight::<String, CountedValue>::new());

        // Solo leader must not clone the produced value.
        let solo_clones = Arc::new(AtomicUsize::new(0));
        let solo = flight
            .run("solo".to_string(), || {
                let c = Arc::clone(&solo_clones);
                async move { CountedValue { value: 7, clones: c } }
            })
            .await;
        assert_eq!(solo.value, 7);
        assert_eq!(solo_clones.load(Ordering::SeqCst), 0);

        // Concurrent waiter triggers a single broadcast clone from the leader + waiter read.
        let shared_clones = Arc::new(AtomicUsize::new(0));
        let leader_started = Arc::new(tokio::sync::Notify::new());
        let release_leader = Arc::new(tokio::sync::Notify::new());

        let f_lead = Arc::clone(&flight);
        let c_lead = Arc::clone(&shared_clones);
        let started = Arc::clone(&leader_started);
        let release = Arc::clone(&release_leader);
        let lead_handle = tokio::spawn(async move {
            f_lead
                .run("shared".to_string(), || {
                    let c = Arc::clone(&c_lead);
                    let started = Arc::clone(&started);
                    let release = Arc::clone(&release);
                    async move {
                        started.notify_one();
                        release.notified().await;
                        CountedValue { value: 99, clones: c }
                    }
                })
                .await
        });

        leader_started.notified().await;
        let f_wait = Arc::clone(&flight);
        let c_wait = Arc::clone(&shared_clones);
        let wait_handle = tokio::spawn(async move {
            f_wait
                .run("shared".to_string(), || {
                    let c = Arc::clone(&c_wait);
                    async move {
                        panic!("waiter must not execute work: {:?}", c);
                    }
                })
                .await
        });

        // Wait until the waiter task has subscribed before releasing the leader.
        while {
            let guard = flight.in_flight.lock().unwrap();
            guard
                .get("shared")
                .is_none_or(|entry| entry.tx.receiver_count() == 0)
        } {
            tokio::task::yield_now().await;
        }
        release_leader.notify_one();

        let lead_res = lead_handle.await.unwrap();
        let wait_res = wait_handle.await.unwrap();
        assert_eq!(lead_res.value, 99);
        assert_eq!(wait_res.value, 99);
        assert_eq!(shared_clones.load(Ordering::SeqCst), 2);
    }
}
