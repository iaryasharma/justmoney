package app.justmoney;

import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

public class BankEmailTest {
    @Test
    public void knowsMailApps() {
        assertTrue(BankEmail.isMailApp("com.google.android.gm"));
        assertTrue(BankEmail.isMailApp("com.microsoft.office.outlook"));
        assertTrue(BankEmail.isMailApp("com.samsung.android.email.provider"));
        assertFalse(BankEmail.isMailApp("com.google.android.apps.nbu.paisa.user"));
        assertFalse(BankEmail.isMailApp("com.google.android.apps.messaging"));
    }

    @Test
    public void cutsTheFooterButKeepsTheAlert() {
        assertEquals("Rs.120.00 has been debited from account 1234. ", BankEmail.alertOf("Rs.120.00 has been debited from account 1234. If you did not authorize this, call us. Never share your OTP."));
        assertTrue(BankEmail.alertOf("Your OTP is 1234 for Rs.500. Do not share it.").contains("OTP"));
    }

    @Test
    public void readsACardBeingUsedAsSpent() {
        assertTrue(BankEmail.alertOf("Card XX1234 has been used for a transaction of INR 240.00").contains("spent"));
    }
}
