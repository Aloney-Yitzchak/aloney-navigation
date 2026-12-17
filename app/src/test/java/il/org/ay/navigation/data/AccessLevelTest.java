package il.org.ay.navigation.data;

import static org.junit.Assert.assertEquals;

import java.util.HashMap;
import java.util.Map;

import org.junit.Test;

/** Access levels (docs/security.md): who stays signed in, and who may edit rooms. */
public class AccessLevelTest {

    private static Map<String, Object> claims(Object... pairs) {
        Map<String, Object> m = new HashMap<>();
        for (int i = 0; i < pairs.length; i += 2) {
            m.put((String) pairs[i], pairs[i + 1]);
        }
        return m;
    }

    @Test
    public void schoolAccountWithoutRole_staysSignedIn_asSchool() {
        assertEquals(AuthManager.Result.SCHOOL, FirebaseAuthManager.levelOf("student@a-y.org.il", claims()));
    }

    @Test
    public void staffRolesAndTheOlderClaim_areStaff() {
        for (String role : new String[] {"teacher", "management", "admin"}) {
            assertEquals(role, AuthManager.Result.STAFF,
                    FirebaseAuthManager.levelOf("t@a-y.org.il", claims("role", role)));
        }
        assertEquals(AuthManager.Result.STAFF,
                FirebaseAuthManager.levelOf("t@a-y.org.il", claims("staff", true)));
    }

    @Test
    public void otherAccounts_areNotLetIn_evenWithAClaim() {
        assertEquals(AuthManager.Result.NOT_SCHOOL,
                FirebaseAuthManager.levelOf("someone@gmail.com", claims("role", "admin")));
        assertEquals(AuthManager.Result.NOT_SCHOOL,
                FirebaseAuthManager.levelOf("x@a-y.org.il.evil.com", claims()));
        assertEquals(AuthManager.Result.NOT_SCHOOL, FirebaseAuthManager.levelOf(null, claims()));
    }

    @Test
    public void capitalLetters_inTheEmail_stillCount() {
        assertEquals(AuthManager.Result.SCHOOL, FirebaseAuthManager.levelOf("Noam@A-Y.org.il", claims()));
    }

    @Test
    public void aRoleThatIsOnlySimilar_isNotStaff() {
        assertEquals(AuthManager.Result.SCHOOL,
                FirebaseAuthManager.levelOf("t@a-y.org.il", claims("role", "Admin", "staff", "true")));
    }
}
