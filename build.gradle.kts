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
    pluginConfiguration {
        version = providers.gradleProperty("pluginVersion")
        ideaVersion {
            sinceBuild = providers.gradleProperty("pluginSinceBuild")
            untilBuild = provider { null }
        }
    }
}

// IDE-level tests (NFR-7). Rider cannot create a light test project without a .NET solution, so these run on
// IntelliJ IDEA of the same platform line; the plugin depends only on com.intellij.modules.platform (NFR-5).
// `./gradlew test` runs the pure engine tests on Rider; `./gradlew testIdea` runs the IDE tests; `check` runs both.
val testIdea by intellijPlatformTesting.testIde.registering {
    type = IntelliJPlatformType.IntellijIdea
    version = providers.gradleProperty("ideTestVersion")
    testFramework(TestFrameworkType.Platform)
    task {
        include("**/ide/**")
    }
}

tasks.test {
    exclude("**/ide/**")
}

tasks.check {
    dependsOn(testIdea)
}
