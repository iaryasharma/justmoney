package app.justmoney;

import java.util.regex.Pattern;

/**
 * A mail app's notification that carries a bank's alert. Mail footers ("Never share your OTP", "If you did not authorise this") trip the
 * filters written for SMS, so they are cut first. SMS never passes through here.
 */
final class BankEmail {
    private BankEmail() { }

    private static final Pattern MAIL_APP = Pattern.compile("(?i)^com\\.google\\.android\\.gm(\\.lite)?$|outlook|\\bemail\\b|\\.mail\\b|yahoo\\.mobile|protonmail");
    private static final Pattern FOOTER = Pattern.compile("(?is)\\b(if\\s+(you\\s+(did|have|do)\\s+not|not\\s+(you|done|u)\\b|this\\s+(was|is)\\s+not)|not\\s+you\\s*\\?|never\\s+share|(do\\s+not|don['\u2019]t)\\s+share|please\\s+do\\s+not|(warm\\s+)?regards\\b).*$");
    private static final Pattern BANK = Pattern.compile("(?i)\\b(bank|hdfc|icici|sbi|axis|kotak|pnb|uco|idfc|idbi|indusind|rbl|bob|canara)\\b");
    private static final Pattern CARD_USED = Pattern.compile("(?i)\\bused\\s+for\\s+(an?\\s+)?(online\\s+)?transaction\\b");

    static boolean isMailApp(String pkg) { return MAIL_APP.matcher(pkg).find(); }

    /** The alert without its footer, worded so the shared payment filter knows a card being "used for a transaction" is money spent. */
    static String alertOf(String all) {
        return CARD_USED.matcher(FOOTER.matcher(all).replaceFirst("")).replaceAll("spent in a transaction");
    }

    static boolean namesBank(String all) { return BANK.matcher(all).find(); }
}
