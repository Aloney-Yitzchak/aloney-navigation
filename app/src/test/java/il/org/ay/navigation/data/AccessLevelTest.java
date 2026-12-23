package il.org.ay.navigation.data;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

/** Access levels (docs/security.md): who stays signed in, and who may edit rooms. */
public class AccessLevelTest {

    @Test
    public void schoolAccountWithoutRole_staysSignedIn_asSchool() {
        assertEquals(AuthManager.Result.SCHOOL, FirebaseAuthManager.levelOf("student@a-y.org.il", null));
    }

    @Test
    public void rolesFromTheList_areStaff() {
        for (String role : new String[] {"teacher", "management", "admin"}) {
            assertEquals(role, AuthManager.Result.STAFF, FirebaseAuthManager.levelOf("t@a-y.org.il", role));
        }
    }

    @Test
    public void otherAccounts_areNotLetIn_evenWithARole() {
        assertEquals(AuthManager.Result.NOT_SCHOOL, FirebaseAuthManager.levelOf("someone@gmail.com", "admin"));
        assertEquals(AuthManager.Result.NOT_SCHOOL, FirebaseAuthManager.levelOf("x@a-y.org.il.evil.com", null));
        assertEquals(AuthManager.Result.NOT_SCHOOL, FirebaseAuthManager.levelOf(null, null));
    }

    @Test
    public void capitalLetters_inTheEmail_stillCount() {
        assertEquals(AuthManager.Result.SCHOOL, FirebaseAuthManager.levelOf("Noam@A-Y.org.il", null));
    }

    @Test
    public void aRoleThatIsOnlySimilar_isNotStaff() {
        assertEquals(AuthManager.Result.SCHOOL, FirebaseAuthManager.levelOf("t@a-y.org.il", "Admin"));
        assertEquals(AuthManager.Result.SCHOOL, FirebaseAuthManager.levelOf("t@a-y.org.il", "staff"));
    }
}
