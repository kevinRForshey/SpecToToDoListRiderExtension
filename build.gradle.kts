import org.jetbrains.intellij.platform.gradle.IntelliJPlatformType
import org.jetbrains.intellij.platform.gradle.TestFrameworkType
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("org.jetbrains.kotlin.jvm") version "2.4.20"
    id("org.jetbrains.intellij.platform") version "2.20.1"
}

group = providers.gradleProperty("pluginGroup").get()
version = providers.gradleProperty("pluginVersion").get()

repositories {
    mavenCentral()
    intellijPlatform { defaultRepositories() }
}

val riderLocalPath: String = providers.gradleProperty("riderLocalPath").get()
    .replaceFirst("~", System.getProperty("user.home"))

dependencies {
    intellijPlatform {
        if (file(riderLocalPath).exists()) local(riderLocalPath)
        else rider(providers.gradleProperty("riderVersion")) { useInstaller = false }
        testFramework(TestFrameworkType.Platform)
    }
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.opentest4j:opentest4j:1.3.0")
}

java {
    sourceCompatibility = JavaVersion.VERSION_25
    targetCompatibility = JavaVersion.VERSION_25
}

tasks.withType<org.jetbrains.kotlin.gradle.tasks.KotlinCompile>().configureEach {
    compilerOptions {
        jvmTarget.set(JvmTarget.JVM_25)
        // Use real JVM default methods instead of generated bridges to platform interfaces (e.g. ToolWindowFactory),
        // which Plugin Verifier reports as overrides of deprecated / experimental API.
        freeCompilerArgs.add("-jvm-default=no-compatibility")
    }
}

intellijPlatform {
    buildSearchableOptions = false
    // JetBrains Plugin Verifier (`./gradlew verifyPlugin`): flags internal / deprecated / missing API use before
    // Marketplace review does. Supported range: 2026.3 (build 263) and newer.
    pluginVerification {
        ides {
            if (file(riderLocalPath).exists()) local(riderLocalPath)
            else create(IntelliJPlatformType.Rider, providers.gradleProperty("riderVersion"))
            create(IntelliJPlatformType.IntellijIdea, providers.gradleProperty("ideTestVersion"))
        }
    }
    // Plugin signing (`./gradlew signPlugin`, also run by publishPlugin). JetBrains Marketplace requires signed
    // plugins. Nothing secret lives in the repo: provide either the PEM contents (CI secrets) or paths to the PEM
    // files (local), plus the private key's password. See README "Signing and publishing".
    signing {
        certificateChain = providers.environmentVariable("CERTIFICATE_CHAIN")
        privateKey = providers.environmentVariable("PRIVATE_KEY")
        certificateChainFile = layout.file(providers.environmentVariable("CERTIFICATE_CHAIN_FILE").map { File(it.replaceFirst(Regex("^~"), System.getProperty("user.home"))) })
        privateKeyFile = layout.file(providers.environmentVariable("PRIVATE_KEY_FILE").map { File(it.replaceFirst(Regex("^~"), System.getProperty("user.home"))) })
        password = providers.environmentVariable("PRIVATE_KEY_PASSWORD")
    }
    // Upload to JetBrains Marketplace (`./gradlew publishPlugin`). Token: Marketplace profile -> My Tokens.
    // Any pre-release version (0.2.0-beta.1, 0.2.0-rc1, ...) goes to the "beta" channel; plain versions go to the
    // default (stable) channel. The very first upload of a new plugin must be done by hand on the Marketplace website.
    publishing {
        token = providers.environmentVariable("PUBLISH_TOKEN")
        channels = providers.gradleProperty("pluginVersion").map { version ->
            listOf(if (version.contains('-')) "beta" else "default")
        }
    }
    pluginConfiguration {
        version = providers.gradleProperty("pluginVersion")
        // Change notes (Marketplace "What's New") come from CHANGELOG.md: the section for the current version, or
        // [Unreleased] when it has none. Self-contained lambda (no script references) for the configuration cache.
        changeNotes = providers.fileContents(layout.projectDirectory.file("CHANGELOG.md")).asText
            .zip(providers.gradleProperty("pluginVersion")) { changelog, version ->
            val sections = Regex("""(?m)^## \[([^\]]+)\][^\n]*\n""").findAll(changelog).toList()
            val section = sections.firstOrNull { it.groupValues[1] == version } ?: sections.firstOrNull { it.groupValues[1] == "Unreleased" }
                ?: return@zip ""
            val next = sections.getOrNull(sections.indexOf(section) + 1)
            val body = changelog.substring(section.range.last + 1, next?.range?.first ?: changelog.length)
                .lines().takeWhile { !it.startsWith("[") || !it.contains("]: ") }

            fun inline(t: String) = t.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
                .replace(Regex("`([^`]+)`"), "<code>$1</code>")
                .replace(Regex("""\*\*([^*]+)\*\*"""), "<b>$1</b>")

            val html = StringBuilder()
            var inList = false
            var item: StringBuilder? = null
            fun flushItem() { item?.let { html.append("<li>").append(inline(it.toString())).append("</li>\n") }; item = null }
            fun closeList() { flushItem(); if (inList) { html.append("</ul>\n"); inList = false } }
            for (line in body) {
                when {
                    line.startsWith("### ") -> { closeList(); html.append("<h3>").append(inline(line.removePrefix("### "))).append("</h3>\n") }
                    line.startsWith("- ") -> { flushItem(); if (!inList) { html.append("<ul>\n"); inList = true }; item = StringBuilder(line.removePrefix("- ")) }
                    line.isBlank() -> closeList()
                    item != null -> item!!.append(' ').append(line.trim())
                    else -> html.append("<p>").append(inline(line.trim())).append("</p>\n")
                }
            }
            closeList()
            html.toString().trim()
        }
        ideaVersion {
            sinceBuild = providers.gradleProperty("pluginSinceBuild")
            untilBuild = provider { null }
        }
    }
}

// IDE-level tests (NFR-7). Rider cannot create a light test project without a .NET solution, so these run on
// IntelliJ IDEA of the same platform line; the plugin depends only on com.intellij.modules.platform (NFR-5).
// `./gradlew test` runs the pure engine tests on Rider; `./gradlew testIdea` runs the IDE tests; `check` runs both.
val testIdea = intellijPlatformTesting.testIde.register("testIdea") {
    type = IntelliJPlatformType.IntellijIdea
    version = providers.gradleProperty("ideTestVersion")
    testFramework(TestFrameworkType.Platform)
    task {
        include("**/ide/**")
    }
}

// `./gradlew screenshots` renders the Marketplace / README screenshots from the real UI into docs/screenshots.
intellijPlatformTesting.testIde.register("screenshots") {
    type = IntelliJPlatformType.IntellijIdea
    version = providers.gradleProperty("ideTestVersion")
    testFramework(TestFrameworkType.Platform)
    task {
        include("**/screenshots/**")
        systemProperty("spectodo.demoSpec", layout.projectDirectory.file("src/test/resources/screenshots/demo-spec.md").asFile.absolutePath)
        systemProperty("spectodo.screenshotDir", layout.projectDirectory.dir("docs/screenshots").asFile.absolutePath)
        // A real (briefly shown) window makes icons and tree renderers paint exactly as in the IDE.
        systemProperty("java.awt.headless", "false")
        providers.environmentVariable("DISPLAY").orNull?.let { environment("DISPLAY", it) }
        outputs.upToDateWhen { false }
        testLogging { showStandardStreams = true }
    }
}

tasks.test {
    exclude("**/ide/**", "**/screenshots/**")
}

// verifyPluginSignature checks the zip that signPlugin produces.
tasks.verifyPluginSignature {
    dependsOn(tasks.signPlugin)
}

tasks.check {
    dependsOn(testIdea)
}
