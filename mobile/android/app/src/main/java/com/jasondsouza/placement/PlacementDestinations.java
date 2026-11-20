package com.jasondsouza.placement;

import java.util.Arrays;
import java.util.List;

final class PlacementDestinations {
    private static final String ORIGIN = "https://placement-student-demo-jasondsouza27s-projects.vercel.app";
    private static final List<String> URLS = Arrays.asList(
        ORIGIN + "/", ORIGIN + "/dashboard/student", ORIGIN + "/dashboard/tpo",
        ORIGIN + "/dashboard/company", ORIGIN + "/privacy"
    );

    private PlacementDestinations() {}

    static boolean isAllowed(String url) {
        return url != null && URLS.contains(url);
    }
}
