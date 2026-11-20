package com.jasondsouza.placement;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class PlacementDestinationsTest {
    @Test
    public void acceptsOnlyTheFiveCanonicalLauncherDestinations() {
        String base = "https://placement-student-demo-jasondsouza27s-projects.vercel.app";
        for (String path : new String[] { "/", "/dashboard/student", "/dashboard/tpo", "/dashboard/company", "/privacy" }) {
            assertTrue("Expected configured destination: " + path, PlacementDestinations.isAllowed(base + path));
        }
    }

    @Test
    public void rejectsDifferentOriginsSchemesCredentialsAndEncodedPaths() {
        for (String url : new String[] {
            null, "", "javascript:alert(1)", "file:///android_asset/index.html", "https://evil.example/",
            "https://placement-student-demo-jasondsouza27s-projects.vercel.app.evil.example/",
            "https://placement-student-demo-jasondsouza27s-projects.vercel.app@evil.example/",
            "https://evil.example@placement-student-demo-jasondsouza27s-projects.vercel.app/",
            "http://placement-student-demo-jasondsouza27s-projects.vercel.app/",
            "https://placement-student-demo-jasondsouza27s-projects.vercel.app:444/",
            "https://placement-student-demo-jasondsouza27s-projects.vercel.app/%2f%2fevil.example/"
        }) assertFalse("Unexpected allowed URL", PlacementDestinations.isAllowed(url));
    }

    @Test
    public void rejectsUnconfiguredPathsQueriesAndFragments() {
        String base = "https://placement-student-demo-jasondsouza27s-projects.vercel.app";
        for (String path : new String[] { "/api/auth/google", "/api/agents/tracker", "/signin", "/privacy?next=https://evil.example", "/#other", "/dashboard/student/../company" }) {
            assertFalse("Unexpected allowed path", PlacementDestinations.isAllowed(base + path));
        }
    }
}
