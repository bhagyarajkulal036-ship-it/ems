

const loginSection = document.getElementById("loginSection");
const registerSection = document.getElementById("registerSection");




document.getElementById("showRegister").addEventListener("click", function(e) {

    e.preventDefault();

    loginSection.hidden = true;
    registerSection.hidden = false;

});




document.getElementById("showLogin").addEventListener("click", function(e) {

    e.preventDefault();

    registerSection.hidden = true;
    loginSection.hidden = false;

});


// LOGIN FUNCTION

document.getElementById("loginForm").addEventListener("submit", async function(e) {

    e.preventDefault();

    const form = e.currentTarget;
    const submitButton = form.querySelector('button[type="submit"]');
    const username = document.getElementById("loginUsername").value;
    const password = document.getElementById("loginPassword").value;

    const message = document.getElementById("loginMessage");
    const originalButtonText = submitButton.textContent;
    let redirecting = false;

    submitButton.disabled = true;
    submitButton.textContent = "Signing in...";
    message.textContent = "Signing in...";

    try {

        const response = await fetch("/api/login", {

            method: "POST",

            headers: {
                "Content-Type": "application/json"
            },

            body: JSON.stringify({
                username: username,
                password: password
            })

        });

        const data = await response.json();

        message.textContent = data.message;

        if (response.ok) {

            redirecting = true;
            window.location.href = "/dashboard.html";

        }

    } catch (error) {

        message.textContent = "Server connection failed.";

    } finally {

        if (!redirecting) {
            submitButton.disabled = false;
            submitButton.textContent = originalButtonText;
        }

    }

});



document.getElementById("registerForm").addEventListener("submit", async function(e) {

    e.preventDefault();

    const username = document.getElementById("registerUsername").value;

    const password = document.getElementById("registerPassword").value;

    const confirmPassword = document.getElementById("confirmPassword").value;

    const message = document.getElementById("registerMessage");


    // CHECK PASSWORD

    if (password !== confirmPassword) {

        message.textContent = "Passwords do not match!";

        return;

    }


    try {

        const response = await fetch("/api/register", {

            method: "POST",

            headers: {
                "Content-Type": "application/json"
            },

            body: JSON.stringify({
                username: username,
                password: password,
                confirmPassword: confirmPassword
            })

        });

        const data = await response.json();

        message.textContent = data.message;


      

        if (response.ok) {

            document.getElementById("registerForm").reset();

            setTimeout(function() {

                registerSection.hidden = true;

                loginSection.hidden = false;

                document.getElementById("registerMessage").textContent = "";

                document.getElementById("loginUsername").value = username;

            }, 1500);

        }

    } catch (error) {

        message.textContent = "Server connection failed.";

    }

});