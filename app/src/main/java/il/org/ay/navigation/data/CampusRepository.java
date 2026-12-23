package il.org.ay.navigation.data;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;

import androidx.annotation.NonNull;

import com.google.firebase.firestore.FirebaseFirestore;

import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.Executor;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import il.org.ay.navigation.logic.RoomSearch;
import il.org.ay.navigation.model.CampusRoom;
import il.org.ay.navigation.model.Favorite;
import il.org.ay.navigation.model.Recent;

/**
 * The one place screens get campus data from (SDD 4, data layer).
 *
 * <p>Firestore is the shared source; Room holds the copy the app actually uses,
 * so navigation works without a network after the first sync (AT-09, NFR-06).
 * {@link #sync} copies from Firestore only when the cloud version is newer, and
 * rejects incomplete data, keeping the old copy. Every Room query runs on a
 * background executor; results come back on the main thread.
 */
public class CampusRepository {

    private static final String TAG = "CampusRepository";
    private static final String PREFS = "campus_sync";
    private static final String KEY_VERSION = "version";

    public enum SyncResult {
        /** A newer version was downloaded and saved. */
        UPDATED,
        /** The phone already has the latest version. */
        UP_TO_DATE,
        /** The cloud data was incomplete; the phone kept its old copy. */
        REJECTED_INCOMPLETE,
        /** No network or a server error; the phone kept its old copy. */
        FAILED
    }

    /** What happened to a staff edit (T24). */
    public enum SaveResult {
        /** The server accepted it; this phone has it, and the others get it on their next sync. */
        SAVED,
        /** No answer from the server yet: Firestore sends it when the network is back. */
        PENDING,
        /** No network, so nothing was sent. */
        NO_NETWORK,
        /** The security rules refused it: not signed in as staff (AT-10). */
        NOT_ALLOWED,
        /** The room is not in the cloud (deleted by another update). */
        NO_SUCH_ROOM,
        /** A name is required. */
        EMPTY_NAME,
        FAILED
    }

    public interface Listener<T> {
        void onResult(T value);
    }

    private static volatile CampusRepository instance;

    private final AppDatabase db;
    private final CampusRemote remote;
    private final SharedPreferences prefs;
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private final Executor main;
    private long lastStamp;
    private final List<Runnable> changeListeners = new CopyOnWriteArrayList<>();

    CampusRepository(AppDatabase db, CampusRemote remote, SharedPreferences prefs, Executor main) {
        this.db = db;
        this.remote = remote;
        this.prefs = prefs;
        this.main = main;
    }

    /** Emulator tests: a fake cloud, set before the first {@link #get}. */
    @androidx.annotation.VisibleForTesting
    public static volatile CampusRemote remoteForTesting;

    public static CampusRepository get(Context context) {
        if (instance == null) {
            synchronized (CampusRepository.class) {
                if (instance == null) {
                    Context app = context.getApplicationContext();
                    Handler handler = new Handler(Looper.getMainLooper());
                    instance = new CampusRepository(AppDatabase.get(app),
                            remoteForTesting != null ? remoteForTesting
                                    : new FirestoreSource(FirebaseFirestore.getInstance()),
                            app.getSharedPreferences(PREFS, Context.MODE_PRIVATE), handler::post);
                }
            }
        }
        return instance;
    }

    /** The version of the copy in Room (0 = never synced). */
    public long localVersion() {
        return prefs.getLong(KEY_VERSION, 0);
    }

    /**
     * After signing in or out: downloads the campus again even if the version did not change,
     * because what an account may read depends on its level (docs/security.md).
     */
    public void resync(@NonNull Listener<SyncResult> listener) {
        prefs.edit().putLong(KEY_VERSION, 0).apply();
        sync(listener);
    }

    /**
     * Signing out: forgets the room names and roles right away, also without a network,
     * then downloads the public layer again.
     */
    public void forgetNamesAndResync(@NonNull Listener<SyncResult> listener) {
        io.execute(() -> {
            db.roomDao().forgetNames();
            main.execute(() -> {
                for (Runnable r : changeListeners) {
                    r.run();
                }
                resync(listener);
            });
        });
    }

    /** Brings Room up to date with Firestore if the cloud version is newer. */
    public void sync(@NonNull Listener<SyncResult> listener) {
        remote.fetchVersion(new CampusRemote.Callback<Long>() {
            @Override
            public void onResult(Long cloudVersion) {
                if (cloudVersion <= localVersion()) {
                    deliver(listener, SyncResult.UP_TO_DATE);
                    return;
                }
                remote.fetchAll(new CampusRemote.Callback<CampusSnapshot>() {
                    @Override
                    public void onResult(CampusSnapshot snapshot) {
                        save(snapshot, listener);
                    }

                    @Override
                    public void onError(Exception e) {
                        Log.w(TAG, "fetchAll failed", e);
                        deliver(listener, SyncResult.FAILED);
                    }
                });
            }

            @Override
            public void onError(Exception e) {
                Log.w(TAG, "fetchVersion failed (offline?)", e);
                deliver(listener, SyncResult.FAILED);
            }
        });
    }

    private void save(CampusSnapshot snapshot, Listener<SyncResult> listener) {
        List<String> problems = snapshot.problems();
        if (!problems.isEmpty()) {
            Log.w(TAG, "rejected version " + snapshot.version + ": " + problems);
            deliver(listener, SyncResult.REJECTED_INCOMPLETE);
            return;
        }
        io.execute(() -> {
            try {
                db.graphDao().replaceCampus(snapshot.nodes, snapshot.edges, snapshot.rooms);
                prefs.edit().putLong(KEY_VERSION, snapshot.version).apply();
                // open screens first, then the caller: once sync() reports UPDATED,
                // every open screen has already been told
                main.execute(() -> {
                    for (Runnable r : changeListeners) {
                        r.run();
                    }
                    listener.onResult(SyncResult.UPDATED);
                });
            } catch (RuntimeException e) {
                Log.w(TAG, "saving version " + snapshot.version + " failed", e);
                deliver(listener, SyncResult.REJECTED_INCOMPLETE);
            }
        });
    }

    /**
     * T24 (FR-10): a staff member saves a room's name and owner. The network is checked
     * first (a read from the server), so an edit made offline is refused right away instead
     * of waiting in a queue. Once the server accepts it, the phone's own copy is updated and
     * a sync brings the new version, so every open screen shows the change.
     */
    public void updateRoom(@NonNull String number, @NonNull String name, @NonNull String owner,
                           @NonNull Listener<SaveResult> listener) {
        String cleanName = name.trim();
        String cleanOwner = owner.trim();
        if (cleanName.isEmpty()) {
            deliver(listener, SaveResult.EMPTY_NAME);
            return;
        }
        remote.fetchVersion(new CampusRemote.Callback<Long>() {
            @Override
            public void onResult(Long cloudVersion) {
                remote.updateRoom(number, cleanName, cleanOwner, new CampusRemote.Callback<SaveResult>() {
                    @Override
                    public void onResult(SaveResult result) {
                        if (result != SaveResult.SAVED) {
                            deliver(listener, result);
                            return;
                        }
                        io.execute(() -> {
                            db.roomDao().updateDetails(number, cleanName, cleanOwner.isEmpty() ? null : cleanOwner);
                            main.execute(() -> {
                                for (Runnable r : changeListeners) {
                                    r.run();
                                }
                                listener.onResult(SaveResult.SAVED);
                                sync(ignored -> { });   // the full new version, in the background
                            });
                        });
                    }

                    @Override
                    public void onError(Exception e) {
                        deliver(listener, SaveResult.FAILED);
                    }
                });
            }

            @Override
            public void onError(Exception e) {
                Log.w(TAG, "updateRoom: no network", e);
                deliver(listener, SaveResult.NO_NETWORK);
            }
        });
    }

    /** FR-01: rooms whose number, name or owner contains the text. */
    public void search(String text, @NonNull Listener<List<CampusRoom>> listener) {
        String query = RoomSearch.normalize(text);
        io.execute(() -> {
            List<CampusRoom> found = query.isEmpty() ? db.roomDao().getAll() : db.roomDao().search(query);
            deliver(listener, RoomSearch.rank(found, query));
        });
    }

    /**
     * Called on the main thread after a sync saved a newer version, so a screen that
     * is already open (search on the first launch) can show the new rooms.
     */
    public void addChangeListener(@NonNull Runnable listener) {
        changeListeners.add(listener);
    }

    public void removeChangeListener(@NonNull Runnable listener) {
        changeListeners.remove(listener);
    }

    /** One room by number, or null when it is not on the phone (T15: the map's destination). */
    public void findRoom(@NonNull String number, @NonNull Listener<CampusRoom> listener) {
        io.execute(() -> deliver(listener, db.roomDao().findByNumber(number)));
    }

    /** Is this room starred? */
    public void isFavorite(@NonNull String number, @NonNull Listener<Boolean> listener) {
        io.execute(() -> deliver(listener, db.favoriteDao().isFavorite(number)));
    }

    /** The path graph from the copy in Room, for route finding (T13, SDD 4: load()). */
    public void loadGraph(@NonNull Listener<CampusGraph> listener) {
        io.execute(() -> deliver(listener,
                new CampusGraph(db.graphDao().getNodes(), db.graphDao().getEdges())));
    }

    /** All rooms, for a quick count or a list. */
    public void allRooms(@NonNull Listener<List<CampusRoom>> listener) {
        io.execute(() -> deliver(listener, db.roomDao().getAll()));
    }

    // ------------------------------------------------------------ favourites and recent (T10, FR-02)

    /** The starred rooms, newest first. */
    public void favorites(@NonNull Listener<List<CampusRoom>> listener) {
        io.execute(() -> deliver(listener, db.favoriteDao().getRooms()));
    }

    /** The numbers of the starred rooms. */
    public void favoriteNumbers(@NonNull Listener<Set<String>> listener) {
        io.execute(() -> deliver(listener, new HashSet<>(db.favoriteDao().getNumbers())));
    }

    /** Stars the room, or removes its star. The listener gets true when it is now a favourite. */
    public void toggleFavorite(@NonNull String number, @NonNull Listener<Boolean> listener) {
        io.execute(() -> {
            boolean starred = db.favoriteDao().isFavorite(number);
            if (starred) {
                db.favoriteDao().remove(new Favorite(number, 0));
            } else {
                db.favoriteDao().add(new Favorite(number, stamp()));
            }
            deliver(listener, !starred);
        });
    }

    /** The rooms chosen lately, latest first, at most {@link RecentDao#MAX_RECENT}. */
    public void recents(@NonNull Listener<List<CampusRoom>> listener) {
        io.execute(() -> deliver(listener, db.recentDao().getRooms()));
    }

    /** Remembers that this room was chosen as a destination; then calls {@code done}. */
    public void addRecent(@NonNull String number, @NonNull Runnable done) {
        io.execute(() -> {
            db.recentDao().add(new Recent(number, stamp()));
            main.execute(done);
        });
    }

    /** A time for ordering; never the same twice, so two quick taps keep their order. */
    private synchronized long stamp() {
        lastStamp = Math.max(System.currentTimeMillis(), lastStamp + 1);
        return lastStamp;
    }

    private <T> void deliver(Listener<T> listener, T value) {
        main.execute(() -> listener.onResult(value));
    }
}
